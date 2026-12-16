"""Catalog matching helpers shared by the importers (title normalisation, title+year index)."""

import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.db.models import Movie

_NON_WORD = re.compile(r"[\W_]+")

TitleIndex = dict[tuple[str, int], set[int]]


def normalize_title(title: str) -> str:
    """Casefold, drop punctuation and collapse whitespace."""
    return _NON_WORD.sub(" ", title.casefold()).strip()


def title_year_index(session: Session) -> TitleIndex:
    """``(normalised title or original title, year)`` -> ids of the catalog movies with it."""
    index: TitleIndex = {}
    rows = select(Movie.id, Movie.title, Movie.original_title, Movie.year)
    for movie_id, title, original_title, year in session.execute(
        rows.where(Movie.year.is_not(None))
    ):
        for name in (title, original_title):
            if name:
                index.setdefault((normalize_title(name), year), set()).add(movie_id)
    return index
