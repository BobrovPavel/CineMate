"""Catalog matching helpers shared by the importers (title normalisation, title+year index)."""

import re
import unicodedata

from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.db.models import Movie

_NON_WORD = re.compile(r"[\W_]+")

TitleIndex = dict[tuple[str, int], set[int]]


_BREVE = "\u0306"  # the mark that turns «и» into «й»


def _strip_marks(text: str) -> str:
    """Drop diacritics (``ё`` -> ``е``, ``é`` -> ``e``) but keep the breve of ``й``."""
    out: list[str] = []
    for char in unicodedata.normalize("NFD", text):
        if unicodedata.combining(char) and not (char == _BREVE and out and out[-1] == "и"):
            continue
        out.append(char)
    return unicodedata.normalize("NFC", "".join(out))


def normalize_title(title: str) -> str:
    """Casefold, ``ё`` = ``е``, ``ı`` = ``i``, no diacritics (``й`` stays), no punctuation.

    Whitespace is collapsed.
    """
    folded = _strip_marks(title.casefold().replace("ı", "i"))
    return _NON_WORD.sub(" ", folded).strip()


def is_latin(text: str) -> bool:
    """``True`` if the text has letters and all of them are Latin."""
    letters = [c for c in text if c.isalpha()]
    return bool(letters) and all(unicodedata.name(c, "").startswith("LATIN") for c in letters)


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
