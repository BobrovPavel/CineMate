"""The franchise (TMDB collection) of a movie: its films from the public set, by release year."""

from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.db.models import Collection, Movie
from cinemate.services.browse import CatalogSnapshot

MIN_FRANCHISE_MOVIES = 2  # a «series» of one film is not shown


@dataclass(frozen=True)
class Franchise:
    id: int
    name: str
    movies: list[Movie]


def franchise_of(
    session: Session, snap: CatalogSnapshot | None, movie: Movie, language: str | None
) -> Franchise | None:
    """The public films of the movie's collection (oldest first, no year last), or ``None`` when
    there is no collection or fewer than ``MIN_FRANCHISE_MOVIES`` of its films are public.
    Found by ``ix_movies_collection_id``; ``snap`` is the public set (``None``: nothing public)."""
    if movie.collection_id is None or snap is None:
        return None
    rank = snap.rank
    members = [
        m
        for m in session.scalars(select(Movie).where(Movie.collection_id == movie.collection_id))
        if m.id in rank
    ]
    if len(members) < MIN_FRANCHISE_MOVIES:
        return None
    collection = session.get(Collection, movie.collection_id)
    if collection is None:
        return None
    members.sort(key=lambda m: (m.year is None, m.year or 0, m.id))
    name = collection.name_ru if language == "ru" and collection.name_ru else collection.name
    return Franchise(id=collection.id, name=name, movies=members)
