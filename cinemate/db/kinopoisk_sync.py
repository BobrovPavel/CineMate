"""Weekly collection of Kinopoisk ratings for the catalog (``sync-kinopoisk-ratings``).

Pages of the Kinopoisk list sorted by votes are read one by one; every rated card is matched to a
catalog movie without any TMDB request and its rating and vote count are written to
``external_ratings`` (source ``kinopoisk``), one commit per page. The runs are logged in
``kinopoisk_sync_runs``: a run that was stopped (captcha, blocking, a deploy that killed the
process) is continued from the page after the last finished one.

Cards that cannot be placed (not found, ambiguous, a second ``kp_id`` for a movie that already has
one) go to ``kinopoisk_review`` for a manual decision (``cinemate kinopoisk-review``); a duplicate
never overwrites the rating. A ``kp_id`` decided as ``skip`` is ignored.

Matching without a ``kp_id`` link goes by steps (the type always has to match and only a single
candidate fits): Wikidata; the original title and the exact year; the original title and a year
±1 (not for a movie shorter than 40 minutes: that stays a hint in the review); the Russian title
against ``title_ru`` with the exact year, when Kinopoisk has no original or writes it in Latin
and ours is in another script. Wikidata beats titles: a movie that Wikidata ties to another
``kp_id`` is never taken by title, and the card Wikidata names replaces a link (and rating) that
was made by title; a link confirmed by Wikidata or decided by hand is left alone.
"""

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from cinemate.db.catalog import CatalogConflict, find_movie, link
from cinemate.db.external_ratings import upsert_external_ratings
from cinemate.db.kinopoisk_review import (
    SKIP,
    forget_case,
    load_reviews,
    record_case,
    record_duplicate_peer,
    unlink_kp,
)
from cinemate.db.match import TitleIndex, is_latin, normalize_title, title_year_index
from cinemate.db.models import KinopoiskReview, KinopoiskSyncRun, Movie, MovieExternalId
from cinemate.kinopoisk import KinopoiskClient, KinopoiskStop, KpItem
from cinemate.wikidata import WikidataEntry

DEFAULT_MAX_PAGES = 4000
EMPTY_PAGES_TO_END = 5
MIN_YEAR_SHIFT_RUNTIME = 40  # minutes: a shorter movie is never taken by a year off by one
STEPS = ("known", "wikidata", "title", "title_year", "title_ru")
RESUME_WINDOW = timedelta(hours=24)
RESUME_ONLY_WINDOW = timedelta(days=7)
ABANDONED_MESSAGE = "прогон оборван (контейнер пересоздан или процесс убит)"
COUNTERS = (
    "pages",
    "seen",
    "without_rating",
    "matched",
    "updated",
    "unmatched",
    "ambiguous",
    "conflicts",
    "duplicates",
)

Progress = Callable[[KinopoiskSyncRun], None]


@dataclass(frozen=True)
class Match:
    outcome: str  # matched / unmatched / ambiguous / conflict / duplicate
    movie_id: int | None = None
    candidates: tuple[int, ...] = ()  # ambiguous: the movies; duplicate: the one movie
    peers: tuple[int, ...] = ()  # duplicate: the other kp_ids of that movie
    step: str = ""  # matched: which of ``STEPS`` found the movie
    replaced: bool = False  # matched: a link made by title was replaced, the rating is the new one


@dataclass(frozen=True)
class SyncOutcome:
    exit_code: int
    run: KinopoiskSyncRun | None  # ``None``: nothing was started
    message: str | None = None
    resumed: bool = False
    steps: Mapping[str, int] | None = None  # matched cards of this process per step of ``STEPS``


def _aware(moment: datetime) -> datetime:
    return moment if moment.tzinfo is not None else moment.replace(tzinfo=UTC)


class _Matcher:
    """Kinopoisk card -> catalog movie id; steps 1-3 of the task, no network."""

    def __init__(self, session: Session, wikidata: Mapping[int, WikidataEntry]) -> None:
        self.session = session
        self.wikidata = wikidata
        self._index: TitleIndex | None = None
        self._multi_cache: dict[int, list[int]] | None = None
        self._ru_index: TitleIndex = {}
        self._owners: dict[tuple[str, int], set[int]] | None = None

    def match(self, item: KpItem) -> Match:
        """Matched movies found by Wikidata or by title get the ``kinopoisk`` link.

        An id taken by another movie is a conflict and nothing is linked. A movie that already
        has a different ``kp_id`` (or several) is a duplicate: nothing is linked or rated.
        """
        known = self.session.get(MovieExternalId, ("kinopoisk", str(item.kp_id)))
        if known is not None:
            group = self._multi().get(known.movie_id)
            if group is None:
                return Match("matched", known.movie_id, step="known")
            return Match(
                "duplicate",
                known.movie_id,
                (known.movie_id,),
                tuple(i for i in group if i != item.kp_id),
            )
        step = "wikidata"
        movie = self._by_wikidata(item)
        if movie is None:
            step, candidates = self._by_title(item)
            if len(candidates) > 1:
                return Match("ambiguous", None, tuple(sorted(candidates)))
            if not candidates:
                return Match("unmatched")
            movie = self.session.get(Movie, next(iter(candidates)))
        owner = self.session.get(MovieExternalId, ("ratings_csv", str(item.kp_id)))
        if owner is not None and owner.movie_id != movie.id:
            return Match("conflict")
        taken = [
            int(i)
            for i in self.session.scalars(
                select(MovieExternalId.external_id).where(
                    MovieExternalId.source == "kinopoisk", MovieExternalId.movie_id == movie.id
                )
            )
        ]
        replaced = False
        if taken and step == "wikidata" and all(self._by_title_only(t, movie) for t in taken):
            for other in taken:
                unlink_kp(self.session, str(other), movie.id)
            taken, replaced = [], True
            self._multi_cache = None
        if taken:
            return Match("duplicate", movie.id, (movie.id,), tuple(taken))
        try:
            with self.session.begin_nested():
                link(self.session, movie, "kinopoisk", item.kp_id)
        except CatalogConflict:
            return Match("conflict")
        return Match("matched", movie.id, step=step, replaced=replaced)

    def _by_title_only(self, kp_id: int, movie: Movie) -> bool:
        """The ``kinopoisk`` link of ``movie`` was made by title: neither Wikidata nor a human
        confirmed it."""
        entry = self.wikidata.get(kp_id)
        if entry is not None and (entry.tmdb_type, entry.tmdb_id) == (
            movie.tmdb_type,
            movie.tmdb_id,
        ):
            return False
        review = self.session.get(KinopoiskReview, kp_id)
        return review is None or review.decision is None

    def _multi(self) -> dict[int, list[int]]:
        """Movies that already have several ``kinopoisk`` ids (from earlier runs): id -> kp_ids."""
        if self._multi_cache is None:
            many = (
                select(MovieExternalId.movie_id)
                .where(MovieExternalId.source == "kinopoisk")
                .group_by(MovieExternalId.movie_id)
                .having(func.count() > 1)
            )
            groups: dict[int, list[int]] = {}
            for movie_id, external_id in self.session.execute(
                select(MovieExternalId.movie_id, MovieExternalId.external_id).where(
                    MovieExternalId.source == "kinopoisk", MovieExternalId.movie_id.in_(many)
                )
            ):
                groups.setdefault(movie_id, []).append(int(external_id))
            self._multi_cache = groups
        return self._multi_cache

    def _by_wikidata(self, item: KpItem) -> Movie | None:
        entry = self.wikidata.get(item.kp_id)
        if entry is None or entry.tmdb_id is None:
            return None
        return find_movie(self.session, tmdb=(entry.tmdb_type, entry.tmdb_id))

    def _wikidata_owners(self) -> dict[tuple[str, int], set[int]]:
        """``(tmdb type, tmdb id)`` -> the ``kp_id``s Wikidata gives that movie."""
        if self._owners is None:
            owners: dict[tuple[str, int], set[int]] = {}
            for kp_id, entry in self.wikidata.items():
                if entry.tmdb_type is not None and entry.tmdb_id is not None:
                    owners.setdefault((entry.tmdb_type, entry.tmdb_id), set()).add(kp_id)
            self._owners = owners
        return self._owners

    def _fits(self, item: KpItem, ids: set[int], *, year_shift: bool = False) -> list[Movie]:
        """The movies of ``ids`` that may take the card: same type, not Wikidata's for another
        ``kp_id``, and (for a shifted year) not a short film."""
        if not ids:
            return []
        owners = self._wikidata_owners()
        found = []
        for movie in self.session.scalars(
            select(Movie).where(Movie.id.in_(ids), Movie.tmdb_type == item.media_type)
        ):
            kp_ids = owners.get((movie.tmdb_type, movie.tmdb_id))
            if kp_ids and item.kp_id not in kp_ids:
                continue
            if year_shift and movie.runtime is not None and movie.runtime < MIN_YEAR_SHIFT_RUNTIME:
                continue
            found.append(movie)
        return found

    def _by_title(self, item: KpItem) -> tuple[str, set[int]]:
        """``(step, movie ids)`` of the first title step that has candidates."""
        name = normalize_title(item.original_title or item.title)
        if not name or item.year is None:
            return "", set()
        if self._index is None:
            self._index = title_year_index(self.session)
            self._ru_index = {}
            rows = select(Movie.id, Movie.title_ru, Movie.year)
            for movie_id, title_ru, year in self.session.execute(
                rows.where(Movie.year.is_not(None), Movie.title_ru.is_not(None))
            ):
                self._ru_index.setdefault((normalize_title(title_ru), year), set()).add(movie_id)
        found = self._fits(item, self._index.get((name, item.year), set()))
        if found:
            return "title", {m.id for m in found}
        near = self._index.get((name, item.year - 1), set()) | self._index.get(
            (name, item.year + 1), set()
        )
        found = self._fits(item, near, year_shift=True)
        if found:
            return "title_year", {m.id for m in found}
        original = item.original_title
        if original is None or is_latin(original):
            ru_name = normalize_title(item.title)
            found = self._fits(item, self._ru_index.get((ru_name, item.year), set()))
            if original is not None:  # same script originals that differ are different movies
                found = [m for m in found if m.original_title and not is_latin(m.original_title)]
            if found:
                return "title_ru", {m.id for m in found}
        return "", set()


def _select_run(
    session: Session, now: datetime, restart: bool, resume_only: bool, write: bool
) -> tuple[KinopoiskSyncRun | None, bool]:
    """``(run, resumed)``: the run to continue, or ``(None, False)`` for a fresh one.

    A run still ``running`` at start belongs to a dead process (the command holds a lock), so it
    is stopped first. Only the latest run can be continued, and only if it is ``stopped``.
    """
    if write:
        for run in session.scalars(
            select(KinopoiskSyncRun).where(KinopoiskSyncRun.status == "running")
        ):
            run.status, run.finished_at, run.error = "stopped", now, ABANDONED_MESSAGE
        else:
            run = None
    last = session.scalars(
        select(KinopoiskSyncRun).order_by(KinopoiskSyncRun.id.desc()).limit(1)
    ).first()
    if restart or last is None or last.status not in ("stopped", "running"):
        return None, False
    window = RESUME_ONLY_WINDOW if resume_only else RESUME_WINDOW
    if now - _aware(last.started_at) >= window:
        return None, False
    return last, True


def sync_kinopoisk_ratings(
    session: Session,
    client: KinopoiskClient,
    *,
    max_pages: int = DEFAULT_MAX_PAGES,
    restart: bool = False,
    resume_only: bool = False,
    dry_run: bool = False,
    wikidata: Mapping[int, WikidataEntry] | None = None,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
    progress: Progress | None = None,
) -> SyncOutcome:
    """Run (or continue) one collection run; the exit code is in the outcome.

    With ``dry_run`` pages are parsed and matched but nothing is written, the run log included.
    """
    write = not dry_run
    run, resumed = _select_run(session, now(), restart, resume_only, write)
    if write:
        session.commit()
    if run is None and resume_only:
        return SyncOutcome(0, None, "незавершённого прогона нет")
    if run is None:
        run = KinopoiskSyncRun(started_at=now(), status="running", last_page=0)
        for name in COUNTERS:
            setattr(run, name, 0)
        if write:
            session.add(run)
    elif write:
        run.status, run.finished_at, run.error = "running", None, None
    if write:
        session.commit()
    elif resumed:  # a dry run starts after the saved page without touching the saved run
        run = KinopoiskSyncRun(
            started_at=run.started_at,
            status="running",
            last_page=run.last_page,
            **{name: 0 for name in COUNTERS},
        )

    matcher = _Matcher(session, wikidata or {})
    steps = dict.fromkeys(STEPS, 0)
    empty_streak = 0
    status, message, code = "done", None, 0
    try:
        while run.pages < max_pages:
            page = run.last_page + 1
            items = client.fetch_page(page)
            rated: dict[int, tuple[float, int | None]] = {}
            reviews = load_reviews(session, [i.kp_id for i in items if i.rating is not None])
            moment = now()
            for item in items:
                run.seen += 1
                if item.rating is None:
                    run.without_rating += 1
                    continue
                known = reviews.get(item.kp_id)
                if known is not None and known.decision == SKIP:
                    continue
                match = matcher.match(item) if write else _dry_match(matcher, item)
                outcome = match.outcome
                if outcome == "matched":
                    run.matched += 1
                    steps[match.step] += 1
                    best = rated.get(match.movie_id)
                    if match.replaced or best is None or (item.votes or 0) > (best[1] or 0):
                        rated[match.movie_id] = (item.rating, item.votes)
                    if write:
                        forget_case(session, reviews, item, match.movie_id, moment)
                elif outcome == "conflict":
                    run.conflicts += 1
                else:
                    counter = "duplicates" if outcome == "duplicate" else outcome
                    setattr(run, counter, getattr(run, counter) + 1)
                    if write:
                        record_case(session, reviews, item, outcome, match.candidates, moment)
                        if outcome == "duplicate":
                            movie = session.get(Movie, match.movie_id)
                            for peer in match.peers:
                                record_duplicate_peer(session, reviews, peer, movie, moment)
            if write:
                run.updated += upsert_external_ratings(session, "kinopoisk", rated)
            run.pages += 1
            run.last_page = page
            if write:
                session.commit()
            if progress is not None:
                progress(run)
            empty_streak = 0 if any(i.rating is not None for i in items) else empty_streak + 1
            if empty_streak >= EMPTY_PAGES_TO_END:
                break
    except KinopoiskStop as stop:
        status = "stopped" if stop.code == 3 else "failed"
        message, code = stop.message, stop.code
    except Exception as exc:
        session.rollback()
        if write:
            _finish(session, run, "failed", f"{type(exc).__name__}: {str(exc)[:200]}", now())
        raise
    if write:
        _finish(session, run, status, message, now())
    return SyncOutcome(code, run, message, resumed, steps)


def _dry_match(matcher: _Matcher, item: KpItem) -> Match:
    """The matching of a dry run: nothing is linked, so the session stays clean."""
    with matcher.session.begin_nested() as savepoint:
        result = matcher.match(item)
        savepoint.rollback()
    return result


def _finish(
    session: Session, run: KinopoiskSyncRun, status: str, error: str | None, now: datetime
) -> None:
    run.status, run.error, run.finished_at = status, error, now
    session.commit()
