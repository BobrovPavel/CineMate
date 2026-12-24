"""The shelves and genre tiles of the collections page (``/movies``, ``/series``).

Everything is picked from the catalogue snapshot in memory (no table scan); the database is read
only for the few hundred movies that were picked (titles, ratings, posters). Shelves hold released
movies only; a genre tile shows the best-known movies of its genre by the weighted IMDb rating
(the order of ``sort=imdb``), and one movie is shown on one tile only.
"""

import heapq
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.db.models import Genre, Movie
from cinemate.services.browse import (
    MIN_INDEXABLE_MOVIES,
    CatalogCache,
    CatalogRow,
    CatalogSnapshot,
    _Entry,
    build_snapshot,
    is_type,
    new_key,
    weighted_imdb,
)
from cinemate.services.public_movies import PublicLimit, as_limit, public_limit

#: Movies on one shelf.
SHELF_SIZE = 12
#: A shelf with fewer movies is not worth showing (a row of two posters looks broken).
MIN_SHELF_ITEMS = 4
#: Candidates picked per shelf: a few spare ones, in case a movie was deleted since the snapshot.
SHELF_CANDIDATES = SHELF_SIZE + 4
#: Posters on a genre tile.
TILE_POSTERS = 2
#: Candidates per genre: the best by IMDb, then the most popular (for a genre without ratings).
TILE_BY_IMDB = 10
TILE_BY_POPULARITY = 6
#: The shelves in the order of the page; the keys are also the ``sort`` of the "show all" link.
SHELF_KEYS = ("new", "liked", "imdb", "popular")


@dataclass(frozen=True)
class OverviewShelf:
    key: str
    rows: list[CatalogRow]


@dataclass(frozen=True)
class OverviewGenre:
    genre: Genre
    count: int
    posters: list[tuple[int, str]]  # (movie id, poster path), at most ``TILE_POSTERS``


@dataclass(frozen=True)
class Overview:
    shelves: list[OverviewShelf]
    genres: list[OverviewGenre]  # the biggest genre first


@dataclass(frozen=True)
class Picked:
    """Ids picked from the snapshot, before the database is read."""

    shelves: dict[str, list[int]]
    likes: dict[int, tuple[int, int]]  # movie id -> (likes, ratings) in the pool
    genre_counts: dict[int, int]
    genre_candidates: dict[int, list[int]]


def pick(snap: CatalogSnapshot, *, pool: str, type: str, today: date) -> Picked:
    """The ids of the shelves and the candidates of the genre tiles, from the snapshot alone."""
    entries = [e for e in snap.entries if is_type(e.type, type)]  # popularity order
    likes = snap.likes.get(pool, {})
    scores = snap.wilson.get(pool, {})
    keyed = [(new_key(e, today), e) for e in entries]
    # not yet to come out (a movie with no date and no year counts as out)
    released = [e for key, e in keyed if key[0] != 2]
    newest = heapq.nsmallest(
        SHELF_CANDIDATES, (item for item in keyed if item[0][0] == 0), key=lambda item: item[0]
    )
    liked = heapq.nsmallest(
        SHELF_CANDIDATES,
        ((-scores[e.id], i, e) for i, e in enumerate(released) if e.id in scores),
        key=lambda item: item[:2],
    )
    rated = [e.imdb for e in entries if e.imdb is not None]
    mean = sum(rated) / len(rated) if rated else 0.0
    best = heapq.nsmallest(
        SHELF_CANDIDATES,
        (e for e in released if e.imdb is not None),
        key=lambda e: -weighted_imdb(e.imdb, e.imdb_votes, mean),  # type: ignore[arg-type]
    )
    shelves = {
        "new": [e.id for _, e in newest],
        "liked": [e.id for _, _, e in liked],
        "imdb": [e.id for e in best],
        "popular": [e.id for e in released[:SHELF_CANDIDATES]],
    }

    by_genre: dict[int, list[_Entry]] = defaultdict(list)
    for e in entries:
        for genre_id in e.genres:
            by_genre[genre_id].append(e)
    candidates: dict[int, list[int]] = {}
    for genre_id, members in by_genre.items():
        scored = [e for e in members if e.imdb is not None]
        genre_mean = sum(e.imdb for e in scored) / len(scored) if scored else 0.0  # type: ignore[misc]
        top = heapq.nsmallest(
            TILE_BY_IMDB,
            scored,
            key=lambda e: -weighted_imdb(e.imdb, e.imdb_votes, genre_mean),  # type: ignore[arg-type]
        )
        ids = [e.id for e in top]
        ids += [e.id for e in members[:TILE_BY_POPULARITY] if e.id not in ids]
        candidates[genre_id] = ids
    counts = {g: len(members) for g, members in by_genre.items()}
    needed = {i for ids in shelves.values() for i in ids}
    return Picked(
        shelves=shelves,
        likes={i: likes[i] for i in needed if i in likes},
        genre_counts=counts,
        genre_candidates=candidates,
    )


def catalog_overview(
    session: Session,
    *,
    pool: str,
    type: str,
    limit: int | PublicLimit | None = None,
    cache: CatalogCache | None = None,
    today: date | None = None,
) -> Overview:
    """Shelves (``new``, ``liked``, ``imdb``, ``popular``; a shelf with fewer than
    ``MIN_SHELF_ITEMS`` movies is left out) and the tiles of the genres with at least
    ``MIN_INDEXABLE_MOVIES`` movies, for the section ``type`` (``movie`` or ``tv``)."""
    limit = public_limit() if limit is None else as_limit(limit)
    if not limit:
        return Overview([], [])
    snap = cache.get(limit) if cache is not None else build_snapshot(session, limit)
    picked = pick(snap, pool=pool, type=type, today=today or datetime.now(UTC).date())

    shelf_ids = {i for ids in picked.shelves.values() for i in ids}
    genres = {
        g.id: g
        for g in session.scalars(
            select(Genre).where(
                Genre.id.in_(
                    [g for g, n in picked.genre_counts.items() if n >= MIN_INDEXABLE_MOVIES]
                )
            )
        )
    }
    tile_ids = {i for g in genres for i in picked.genre_candidates.get(g, [])}
    movies = {m.id: m for m in session.scalars(select(Movie).where(Movie.id.in_(shelf_ids)))}
    posters = {
        movie_id: path
        for movie_id, path in session.execute(
            select(Movie.id, Movie.poster_path).where(
                Movie.id.in_(tile_ids), Movie.poster_path.is_not(None), Movie.poster_path != ""
            )
        )
    }

    shelves = []
    for key in SHELF_KEYS:
        rows = []
        for movie_id in picked.shelves[key]:
            movie = movies.get(movie_id)
            if movie is None:  # deleted since the snapshot was taken
                continue
            got = picked.likes.get(movie_id)
            rows.append(
                CatalogRow(
                    movie=movie,
                    like_percent=round(100 * got[0] / got[1], 1) if got else None,
                    ratings_count=got[1] if got else 0,
                )
            )
        if len(rows) >= MIN_SHELF_ITEMS:
            shelves.append(OverviewShelf(key, rows[:SHELF_SIZE]))

    # The smaller genres choose first: a big genre has plenty of well-known movies to spare.
    used: set[int] = set()
    chosen: dict[int, list[tuple[int, str]]] = {}
    for genre_id in sorted(genres, key=lambda g: (picked.genre_counts[g], g)):
        found: list[tuple[int, str]] = []
        for movie_id in picked.genre_candidates.get(genre_id, []):
            if movie_id in used or movie_id not in posters:
                continue
            found.append((movie_id, posters[movie_id]))
            used.add(movie_id)
            if len(found) == TILE_POSTERS:
                break
        chosen[genre_id] = found
    tiles = [
        OverviewGenre(genres[g], picked.genre_counts[g], chosen[g])
        for g in sorted(genres, key=lambda g: (-picked.genre_counts[g], genres[g].name_en))
    ]
    return Overview(shelves, tiles)


__all__ = [
    "MIN_SHELF_ITEMS",
    "SHELF_KEYS",
    "SHELF_SIZE",
    "Overview",
    "OverviewGenre",
    "OverviewShelf",
    "catalog_overview",
    "pick",
]
