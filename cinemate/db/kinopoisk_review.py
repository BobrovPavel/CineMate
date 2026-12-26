"""Manual review of Kinopoisk movies the sync could not place (``cinemate kinopoisk-review``).

The sync run writes every ``unmatched`` / ``ambiguous`` / ``duplicate`` card to
``kinopoisk_review``; ``export`` dumps the open ones to a CSV, a human fills ``decision`` and
``apply`` links the ids and writes the ratings. A decided ``kp_id`` is never listed again.
"""

import csv
import json
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from cinemate.db.catalog import find_movie, movie_from_details
from cinemate.db.external_ratings import upsert_external_ratings
from cinemate.db.match import normalize_title
from cinemate.db.models import ExternalRating, KinopoiskReview, Movie, MovieExternalId
from cinemate.kinopoisk import KpItem
from cinemate.tmdb import TmdbClient, TmdbError

KINDS = ("unmatched", "ambiguous", "duplicate")
SKIP = "skip"
KP_URL = "https://www.kinopoisk.ru/film/{}/"
TMDB_URL = "https://www.themoviedb.org/{}/{}"
SEPARATOR = " | "
COLUMNS = (
    "kp_id",
    "kp_url",
    "kind",
    "title",
    "original_title",
    "year",
    "type",
    "rating",
    "votes",
    "movie_ids",
    "candidate_titles",
    "candidate_years",
    "tmdb_urls",
    "hint",
    "decision",
)
YEAR_HINT = "год ±1"


def aware(moment: datetime) -> datetime:
    return moment if moment.tzinfo is not None else moment.replace(tzinfo=UTC)


def parse_ids(text: str | None) -> list[int]:
    return [int(part) for part in text.split(",")] if text else []


def load_reviews(session: Session, kp_ids: Iterable[int]) -> dict[int, KinopoiskReview]:
    ids = list(kp_ids)
    if not ids:
        return {}
    return {
        r.kp_id: r
        for r in session.scalars(select(KinopoiskReview).where(KinopoiskReview.kp_id.in_(ids)))
    }


def record_case(
    session: Session,
    reviews: dict[int, KinopoiskReview],
    item: KpItem,
    kind: str,
    candidates: Iterable[int],
    now: datetime,
) -> None:
    """Add the card to the list or refresh it; a decided case keeps its kind and decision."""
    row = reviews.get(item.kp_id)
    ids = ",".join(str(i) for i in sorted(candidates)) or None
    if row is None:
        row = KinopoiskReview(kp_id=item.kp_id, first_seen_at=now, kind=kind, candidates=ids)
        session.add(row)
        reviews[item.kp_id] = row
    elif row.decision is None:
        row.kind, row.candidates = kind, ids
    row.title, row.original_title, row.year = item.title, item.original_title, item.year
    row.media_type, row.rating, row.votes = item.media_type, item.rating, item.votes
    row.last_seen_at = now


def record_duplicate_peer(
    session: Session,
    reviews: dict[int, KinopoiskReview],
    kp_id: int,
    movie: Movie,
    now: datetime,
) -> None:
    """The other ``kp_id`` of a duplicate pair: listed from catalog data if not seen yet.

    ``reviews`` holds only the cards of the current page; the peer may already be listed from an
    earlier page or run, so the table is checked before a new row is added.
    """
    row = reviews.get(kp_id)
    if row is None:
        row = session.get(KinopoiskReview, kp_id)
        if row is not None:
            reviews[kp_id] = row
    if row is None:
        rating = session.get(ExternalRating, (movie.id, "kinopoisk"))
        row = KinopoiskReview(
            kp_id=kp_id,
            kind="duplicate",
            title=movie.title,
            original_title=movie.original_title,
            year=movie.year,
            media_type=movie.tmdb_type,
            rating=rating.value if rating else None,
            votes=rating.votes if rating else None,
            first_seen_at=now,
        )
        session.add(row)
        reviews[kp_id] = row
    if row.decision is None:
        row.kind, row.candidates = "duplicate", str(movie.id)
    row.last_seen_at = now


def forget_case(
    session: Session,
    reviews: dict[int, KinopoiskReview],
    item: KpItem,
    movie_id: int,
    now: datetime,
) -> None:
    """The card matched normally: an open case of it is gone, a decided one stays.

    An open ``duplicate`` stays while another open duplicate points at the same movie: the
    pair is listed together until one of them is decided.
    """
    row = reviews.get(item.kp_id)
    if row is None or row.decision is not None:
        return
    if row.kind == "duplicate":
        rival = session.scalar(
            select(KinopoiskReview.kp_id).where(
                KinopoiskReview.kind == "duplicate",
                KinopoiskReview.decision.is_(None),
                KinopoiskReview.candidates == str(movie_id),
                KinopoiskReview.kp_id != item.kp_id,
            )
        )
        if rival is not None:
            record_case(session, reviews, item, "duplicate", [movie_id], now)
            return
    session.delete(row)
    del reviews[item.kp_id]


# ---------------------------------------------------------------- export


@dataclass(frozen=True)
class _Candidate:
    movie_id: int
    title: str
    year: int | None
    tmdb_url: str


def _candidate(movie: Movie) -> _Candidate:
    url = TMDB_URL.format(movie.tmdb_type, movie.tmdb_id) if movie.tmdb_id is not None else ""
    return _Candidate(movie.id, movie.title or movie.original_title or "", movie.year, url)


def _year_hints(session: Session, row: KinopoiskReview) -> list[Movie]:
    """Catalog movies with the same title and type but a year one off; never linked."""
    if row.year is None or row.media_type is None:
        return []
    names = {normalize_title(n) for n in (row.original_title, row.title) if n}
    names.discard("")
    if not names:
        return []
    found: dict[int, Movie] = {}
    for movie in session.scalars(
        select(Movie).where(
            Movie.tmdb_type == row.media_type,
            Movie.year.in_((row.year - 1, row.year + 1)),
        )
    ):
        if {normalize_title(n) for n in (movie.title, movie.original_title) if n} & names:
            found[movie.id] = movie
    return sorted(found.values(), key=lambda m: m.id)


def open_cases(
    session: Session, kind: str | None = None, limit: int | None = None
) -> list[KinopoiskReview]:
    """Open cases, the most voted first."""
    query = select(KinopoiskReview).where(KinopoiskReview.decision.is_(None))
    if kind is not None:
        query = query.where(KinopoiskReview.kind == kind)
    query = query.order_by(
        KinopoiskReview.votes.is_(None), KinopoiskReview.votes.desc(), KinopoiskReview.kp_id
    )
    if limit is not None:
        query = query.limit(limit)
    return list(session.scalars(query))


def export_review(
    session: Session, out: Path, kind: str | None = None, limit: int | None = None
) -> int:
    """Write the open cases to ``out`` (UTF-8 CSV, empty ``decision``); returns the row count."""
    cases = open_cases(session, kind, limit)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(COLUMNS)
        for row in cases:
            ids = parse_ids(row.candidates)
            movies = [m for i in ids if (m := session.get(Movie, i)) is not None]
            hint = ""
            if row.kind == "unmatched":
                movies = _year_hints(session, row)
                hint = YEAR_HINT if movies else ""
            cands = [_candidate(m) for m in movies]
            if (
                row.kind == "unmatched"
            ):  # variants TMDB gave to ``find-missing``, not in the catalog
                known = {c.tmdb_url for c in cands}
                for tmdb_type, tmdb_id, title, year in load_candidates(row.tmdb_candidates):
                    url = TMDB_URL.format(tmdb_type, tmdb_id)
                    if url not in known:
                        cands.append(_Candidate(0, title, year, url))
                        known.add(url)
            writer.writerow(
                [
                    row.kp_id,
                    KP_URL.format(row.kp_id),
                    row.kind,
                    row.title or "",
                    row.original_title or "",
                    "" if row.year is None else row.year,
                    row.media_type or "",
                    "" if row.rating is None else row.rating,
                    "" if row.votes is None else row.votes,
                    SEPARATOR.join("" if c.movie_id == 0 else str(c.movie_id) for c in cands),
                    SEPARATOR.join(c.title for c in cands),
                    SEPARATOR.join("" if c.year is None else str(c.year) for c in cands),
                    SEPARATOR.join(c.tmdb_url for c in cands),
                    hint,
                    "",
                ]
            )
    return len(cases)


# ---------------------------------------------------------------- apply


def load_candidates(text: str | None) -> list[tuple[str, int, str, int | None]]:
    """The variants ``find-missing`` stored in ``tmdb_candidates``: ``(type, id, title, year)``;
    anything unreadable gives ``[]``."""
    try:
        rows = json.loads(text) if text else []
        return [(str(t), int(i), str(title), y) for t, i, title, y in rows]
    except (ValueError, TypeError):
        return []


@dataclass
class ApplyStats:
    applied: int = 0
    skipped: int = 0
    errors: list[tuple[int, str]] = field(default_factory=list)


class _RowError(Exception):
    pass


def parse_decision(text: str) -> tuple[str, int | tuple[str, int] | None]:
    """``('skip', None)``, ``('movie', id)`` or ``('tmdb', (type, id))``; ``ValueError`` if bad."""
    value = text.strip().lower()
    if value == SKIP:
        return "skip", None
    try:
        if value.startswith("movie:"):
            return "movie", int(value[6:])
        if value.startswith("tmdb:"):
            kind, _, number = value[5:].partition("/")
            if kind in ("movie", "tv"):
                return "tmdb", (kind, int(number))
    except ValueError:
        pass
    raise ValueError(f"неизвестное решение {text!r}")


def _read_rows(path: Path) -> list[tuple[int, dict[str, str]]]:
    with path.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        missing = {"kp_id", "decision"} - set(reader.fieldnames or ())
        if missing:
            raise ValueError(f"в файле нет колонок: {', '.join(sorted(missing))}")
        return [(reader.line_num, row) for row in reader]


def unlink_kp(session: Session, kp_id: str, movie_id: int) -> None:
    """Drop a ``kinopoisk`` link and, if it was the movie's last one, its Kinopoisk rating."""
    session.execute(
        delete(MovieExternalId).where(
            MovieExternalId.source == "kinopoisk",
            MovieExternalId.external_id == kp_id,
            MovieExternalId.movie_id == movie_id,
        )
    )
    session.flush()
    left = session.scalar(
        select(func.count())
        .select_from(MovieExternalId)
        .where(MovieExternalId.source == "kinopoisk", MovieExternalId.movie_id == movie_id)
    )
    if not left:
        session.execute(
            delete(ExternalRating).where(
                ExternalRating.movie_id == movie_id, ExternalRating.source == "kinopoisk"
            )
        )


def _add_from_tmdb(session: Session, client: TmdbClient | None, pair: tuple[str, int]) -> Movie:
    """Create the catalog movie of a TMDB pair; ``_RowError`` if that cannot be done."""
    name = f"{pair[0]}/{pair[1]}"
    if client is None:
        raise _RowError(f"фильма {name} нет в каталоге (без TMDB_API_KEY он не добавляется)")
    try:
        details = client.fetch_details(*pair)
    except TmdbError as exc:
        raise _RowError(f"TMDB не ответил по {name}: {exc}") from None
    if details is None:
        raise _RowError(f"фильма {name} нет в TMDB (404)")
    return movie_from_details(session, details)


def _catalog_peer_row(session: Session, kp_id: int, movie: Movie, now: datetime) -> KinopoiskReview:
    reviews = load_reviews(session, [kp_id])
    record_duplicate_peer(session, reviews, kp_id, movie, now)
    return reviews[kp_id]


def _bind(
    session: Session,
    row: KinopoiskReview,
    movie: Movie,
    own_decisions: set[int],
    now: datetime,
) -> None:
    """Pin ``row.kp_id`` to ``movie``: move its link, free the movie from other ids, rate it."""
    kp = str(row.kp_id)
    for link in session.scalars(
        select(MovieExternalId).where(
            MovieExternalId.source == "kinopoisk", MovieExternalId.external_id == kp
        )
    ).all():
        if link.movie_id != movie.id:
            unlink_kp(session, kp, link.movie_id)
    others = session.scalars(
        select(MovieExternalId.external_id).where(
            MovieExternalId.source == "kinopoisk",
            MovieExternalId.movie_id == movie.id,
            MovieExternalId.external_id != kp,
        )
    ).all()
    for other in others:
        other_id = int(other)
        peer = session.get(KinopoiskReview, other_id) or _catalog_peer_row(
            session, other_id, movie, now
        )
        unlink_kp(session, other, movie.id)
        if other_id not in own_decisions:
            peer.decision, peer.decided_at = SKIP, now
    if session.get(MovieExternalId, ("kinopoisk", kp)) is None:
        session.add(MovieExternalId(source="kinopoisk", external_id=kp, movie_id=movie.id))
        session.flush()
    if row.rating is not None:
        upsert_external_ratings(session, "kinopoisk", {movie.id: (row.rating, row.votes)}, now)


def _skip(session: Session, row: KinopoiskReview) -> None:
    """``skip``: the id is not ours, so it is unlinked from whatever movie held it."""
    kp = str(row.kp_id)
    for link in session.scalars(
        select(MovieExternalId).where(
            MovieExternalId.source == "kinopoisk", MovieExternalId.external_id == kp
        )
    ).all():
        unlink_kp(session, kp, link.movie_id)


def apply_decisions(
    session: Session,
    path: Path,
    now: datetime | None = None,
    client: TmdbClient | None = None,
) -> ApplyStats:
    """Apply the ``decision`` column of an exported file; the caller commits.

    A row with an error is skipped (its line number is in ``errors``) and changes nothing.
    A decision identical to the stored one is not applied again. ``tmdb:<type>/<id>`` of a movie
    that is not in the catalog adds it from TMDB when a ``client`` is given; without one, or if
    TMDB does not know the pair, it is an error of that row.
    """
    now = now or datetime.now(UTC)
    rows = _read_rows(path)
    stats = ApplyStats()
    own: set[int] = set()
    for _, raw in rows:
        try:
            if (raw.get("decision") or "").strip():
                own.add(int(raw["kp_id"]))
        except (TypeError, ValueError):
            pass
    bound: dict[int, int] = {}  # movie id -> kp_id pinned to it in this file
    for line, raw in rows:
        text = (raw.get("decision") or "").strip()
        if not text:
            stats.skipped += 1
            continue
        try:
            with session.begin_nested():
                changed = _apply_row(session, raw, text, own, bound, now, client)
        except (_RowError, ValueError) as exc:
            stats.errors.append((line, str(exc)))
            continue
        if changed:
            stats.applied += 1
        else:
            stats.skipped += 1
    return stats


def _apply_row(
    session: Session,
    raw: dict[str, str],
    text: str,
    own: set[int],
    bound: dict[int, int],
    now: datetime,
    client: TmdbClient | None = None,
) -> bool:
    try:
        kp_id = int((raw.get("kp_id") or "").strip())
    except ValueError:
        raise _RowError("kp_id не число") from None
    row = session.get(KinopoiskReview, kp_id)
    if row is None:
        raise _RowError(f"kp_id {kp_id} нет в списке на разбор")
    kind, target = parse_decision(text)
    text = {"skip": SKIP, "movie": f"movie:{target}"}.get(
        kind, f"tmdb:{target[0]}/{target[1]}" if kind == "tmdb" else text
    )
    if kind == "skip":
        if row.decision == SKIP:
            return False
        _skip(session, row)
    else:
        if kind == "movie":
            movie = session.get(Movie, target)
            if movie is None:
                raise _RowError(f"фильма {target} нет в каталоге")
        else:
            movie = find_movie(session, tmdb=target)
            if movie is None:
                movie = _add_from_tmdb(session, client, target)
        taken = bound.get(movie.id)
        if taken is not None and taken != kp_id:
            raise _RowError(f"фильм {movie.id} уже закреплён за kp_id {taken} в этом файле")
        if row.decision == text:
            bound[movie.id] = kp_id
            return False
        _bind(session, row, movie, own, now)
        bound[movie.id] = kp_id
    row.decision, row.decided_at = text, now
    session.flush()
    return True
