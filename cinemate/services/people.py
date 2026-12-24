"""Open pages of people (actors, directors, creators): which films they list and who is indexed.

A person's films come from ``movie_credits`` through ``ix_movie_credits_person_id`` and are cut to
the public set with the catalogue snapshot (no scan of ``movies``, ``ratings`` or credits per
request). The sitemap list is counted over the public set once per ``ttl`` in the background, like
the catalogue snapshot.
"""

import logging
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, replace

from sqlalchemy import Select, case, distinct, func, or_, select
from sqlalchemy.orm import Session, sessionmaker

from cinemate.db.models import Movie, MovieCredit, Person
from cinemate.services.browse import CatalogSnapshot, _public_ids
from cinemate.services.public_movies import SITEMAP_MAX, PublicLimit, as_limit, public_limit

log = logging.getLogger(__name__)

#: A page is open for search engines when one list has at least this many public films.
PERSON_MIN_PUBLIC_MOVIES = 5
PEOPLE_TTL_SECONDS = 3600
DIRECTING_ROLES = ("director", "creator")


@dataclass(frozen=True)
class PersonMovie:
    movie: Movie
    role: str | None  # the character for actors, ``director`` or ``creator`` otherwise
    like_percent: float | None
    ratings_count: int


@dataclass(frozen=True)
class PersonFilmography:
    actor: list[PersonMovie]
    director: list[PersonMovie]

    @property
    def best(self) -> int:
        return max(len(self.actor), len(self.director))


def is_indexable(person: Person, filmography: PersonFilmography) -> bool:
    """The one rule of an open person page: a photo and enough public films in one list."""
    return bool(person.profile_path) and filmography.best >= PERSON_MIN_PUBLIC_MOVIES


def _order(snap: CatalogSnapshot, pool: str, ids: set[int]) -> list[int]:
    """Liked by our viewers first (share, then ratings), then by popularity."""
    likes = snap.likes.get(pool, {})
    rank = snap.rank

    def key(movie_id: int):
        got = likes.get(movie_id)
        if got is None:
            return (1, 0.0, 0, rank[movie_id])
        return (0, -(got[0] / got[1]), -got[1], rank[movie_id])

    return sorted(ids, key=key)


def filmography(
    session: Session, snap: CatalogSnapshot, person_id: int, pool: str
) -> PersonFilmography:
    """Public films of a person in two lists (acting; directing, «creator» for series)."""
    credits = session.execute(
        select(MovieCredit.movie_id, MovieCredit.role, MovieCredit.character, MovieCredit.ord)
        .where(
            MovieCredit.person_id == person_id,
            MovieCredit.role.in_(("cast", *DIRECTING_ROLES)),
        )
        .order_by(MovieCredit.ord, MovieCredit.movie_id)
    ).all()
    acting: dict[int, str | None] = {}
    directing: dict[int, str] = {}
    for movie_id, role, character, _ord in credits:
        if movie_id not in snap.rank:
            continue
        if role == "cast":
            acting.setdefault(movie_id, character or None)
        elif role == "creator" or movie_id not in directing:
            directing[movie_id] = role
    movies = {
        m.id: m for m in session.scalars(select(Movie).where(Movie.id.in_({*acting, *directing})))
    }
    likes = snap.likes.get(pool, {})

    def items(roles: dict[int, str | None]) -> list[PersonMovie]:
        out = []
        for movie_id in _order(snap, pool, {i for i in roles if i in movies}):
            got = likes.get(movie_id)
            out.append(
                PersonMovie(
                    movie=movies[movie_id],
                    role=roles[movie_id],
                    like_percent=round(100 * got[0] / got[1], 1) if got else None,
                    ratings_count=got[1] if got else 0,
                )
            )
        return out

    return PersonFilmography(actor=items(acting), director=items(directing))


@dataclass(frozen=True)
class PersonEntry:
    id: int
    name: str


@dataclass(frozen=True)
class _Snapshot:
    people: tuple[PersonEntry, ...]
    at: float


def _sitemap_query(limit: PublicLimit) -> Select:
    ids = _public_ids(limit).subquery()
    acting = func.count(distinct(case((MovieCredit.role == "cast", MovieCredit.movie_id))))
    directing = func.count(
        distinct(case((MovieCredit.role.in_(DIRECTING_ROLES), MovieCredit.movie_id)))
    )
    counts = (
        select(MovieCredit.person_id, acting.label("acting"), directing.label("directing"))
        .where(MovieCredit.movie_id.in_(select(ids.c.id)))
        .group_by(MovieCredit.person_id)
        .having(or_(acting >= PERSON_MIN_PUBLIC_MOVIES, directing >= PERSON_MIN_PUBLIC_MOVIES))
        .subquery()
    )
    return (
        select(Person.id, Person.name)
        .join(counts, counts.c.person_id == Person.id)
        .where(Person.profile_path.is_not(None), Person.profile_path != "")
        .order_by((counts.c.acting + counts.c.directing).desc(), Person.id)
        .limit(SITEMAP_MAX)
    )


class PeopleCache:
    """The people of the sitemap per public-set ``limit``, rebuilt in the background."""

    def __init__(
        self,
        session_factory: sessionmaker[Session],
        ttl: float = PEOPLE_TTL_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._factory = session_factory
        self._ttl = ttl
        self._clock = clock
        self._lock = threading.Lock()
        self._snapshots: dict[int, _Snapshot] = {}
        self._refreshing: set[int] = set()
        self.thread: threading.Thread | None = None

    def _build(self, limit: PublicLimit) -> _Snapshot:
        with self._factory() as session:
            rows = session.execute(_sitemap_query(limit)).all()
        return _Snapshot(tuple(PersonEntry(i, n) for i, n in rows), self._clock())

    def _refresh(self, limit: PublicLimit) -> None:
        try:
            snap = self._build(limit)
            with self._lock:
                self._snapshots[limit] = snap
        except Exception:
            log.exception("people list rebuild failed; keeping the old one")
            with self._lock:
                old = self._snapshots.get(limit)
                if old is not None:
                    self._snapshots[limit] = replace(old, at=self._clock())
        finally:
            with self._lock:
                self._refreshing.discard(limit)

    def sitemap(self, limit: int | PublicLimit | None = None) -> list[PersonEntry]:
        limit = public_limit() if limit is None else as_limit(limit)
        if not limit:
            return []
        with self._lock:
            snap = self._snapshots.get(limit)
            if snap is not None and self._clock() - snap.at < self._ttl:
                return list(snap.people)
            if snap is not None:
                if limit not in self._refreshing:
                    self._refreshing.add(limit)
                    self.thread = threading.Thread(target=self._refresh, args=(limit,), daemon=True)
                    self.thread.start()
                return list(snap.people)
        fresh = self._build(limit)
        with self._lock:
            self._snapshots[limit] = fresh
        return list(fresh.people)

    def warm(self) -> None:
        try:
            self.sitemap()
        except Exception:
            log.exception("people list warm-up failed")

    def invalidate(self) -> None:
        with self._lock:
            self._snapshots.clear()
