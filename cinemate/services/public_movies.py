"""The public set of movies: open pages with server rendering, indexed and in the sitemap.

One rule for everything (sitemap, pages, API): a movie is public when it has a TMDB pair, a
poster and an overview and is among the ``PUBLIC_MOVIES_LIMIT`` most popular such movies
(TMDB popularity, then our like count). Other movies still open for users, but with ``noindex``.
"""

import os
from collections.abc import Mapping

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from cinemate.db.models import Movie

LIMIT_ENV = "PUBLIC_MOVIES_LIMIT"
DEFAULT_LIMIT = 30000

_tmdb_pop = func.coalesce(Movie.tmdb_popularity, 0.0)
_likes = func.coalesce(Movie.popularity_score, 0.0)

# Movie.id desc is the last tie-break, so the order is total and stable.
ORDER = (_tmdb_pop.desc(), _likes.desc(), Movie.id.asc())


def public_limit(environ: Mapping[str, str] | None = None) -> int:
    """``PUBLIC_MOVIES_LIMIT`` (default 30000); ``0`` closes the set. Raises ``ValueError``
    naming the variable for anything that is not a non-negative integer."""
    raw = (environ if environ is not None else os.environ).get(LIMIT_ENV, "").strip()
    if not raw:
        return DEFAULT_LIMIT
    try:
        value = int(raw)
    except ValueError:
        raise ValueError(f"{LIMIT_ENV} must be a non-negative integer") from None
    if value < 0:
        raise ValueError(f"{LIMIT_ENV} must be a non-negative integer")
    return value


def _eligible():
    return and_(
        Movie.tmdb_id.is_not(None),
        Movie.tmdb_type.is_not(None),
        Movie.poster_path.is_not(None),
        Movie.poster_path != "",
        Movie.overview.is_not(None),
        func.length(func.trim(Movie.overview)) > 0,
    )


def is_public(session: Session, movie: Movie, limit: int) -> bool:
    """Whether ``movie`` belongs to the public set of size ``limit``."""
    if limit <= 0 or not (
        movie.tmdb_id is not None
        and movie.tmdb_type
        and movie.poster_path
        and movie.overview
        and movie.overview.strip()
    ):
        return False
    pop = movie.tmdb_popularity or 0.0
    likes = movie.popularity_score or 0.0
    ahead = session.scalar(
        select(func.count())
        .select_from(Movie)
        .where(
            _eligible(),
            or_(
                _tmdb_pop > pop,
                and_(_tmdb_pop == pop, _likes > likes),
                and_(_tmdb_pop == pop, _likes == likes, Movie.id < movie.id),
            ),
        )
    )
    return (ahead or 0) < limit


def public_movies(session: Session, limit: int) -> list[Movie]:
    """The public set, most popular first (the sitemap source)."""
    if limit <= 0:
        return []
    return list(session.scalars(select(Movie).where(_eligible()).order_by(*ORDER).limit(limit)))
