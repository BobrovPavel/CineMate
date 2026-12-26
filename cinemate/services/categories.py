"""Hidden categories: what the automatic rule lowered in the feed and the user's overrides.

No web framework is used here; writes only flush, the caller commits.
"""

from bisect import bisect_left
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.config import RecommenderSettings
from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import Collection, Company, Genre, Movie, Rating, User, UserCategoryPref
from cinemate.recommender.categories import (
    ANIME_KEY,
    ANIME_KIND,
    COLLECTION_KIND,
    GENRE_KIND,
    KINDS,
    STUDIO_KIND,
    CategoryKey,
    column_categories,
)
from cinemate.services.recommendations import lowered_categories, with_fresh_row

CATEGORY_MODES = ("show", "hide", "auto")


@dataclass(frozen=True)
class CategoryView:
    """A category moved down in the feed: ``state`` is ``hidden`` (by the rule) or
    ``hidden_manual`` (by the user). ``disliked`` of ``rated`` is the "N of N"."""

    kind: str
    key: str
    name: str
    name_ru: str
    disliked: int
    rated: int
    state: str


_STATE_ORDER = {"hidden": 0, "hidden_manual": 1}


def set_category_mode(session: Session, user: User, kind: str, key: str, mode: str) -> None:
    """``show`` keeps the category in the feed despite the ratings, ``hide`` moves it down
    whatever the share, ``auto`` removes the override so the rule decides again. Every ``show``
    stores a new return date, so earlier ratings stop counting (repeated requests included).
    Raises ``ValueError`` for an unknown kind or mode."""
    if kind not in KINDS:
        raise ValueError(f"unknown category kind: {kind!r}")
    if mode not in CATEGORY_MODES:
        raise ValueError(f"unknown category mode: {mode!r}")
    pref = session.get(UserCategoryPref, (user.id, kind, key))
    if mode == "auto":
        if pref is not None:
            session.delete(pref)
    elif pref is None:
        session.add(UserCategoryPref(user_id=user.id, kind=kind, key=key, mode=mode))
    elif pref.mode != mode or mode == "show":
        # Every return to the feed restarts the count, even when the mode is already ``show``.
        pref.mode = mode
        pref.updated_at = datetime.now(UTC)
    session.flush()


def set_category_pref(session: Session, user: User, kind: str, key: str, show: bool) -> None:
    """``show=True`` keeps the category in the feed despite the ratings; ``False`` removes the
    override so the automatic rule decides again. Raises ``ValueError`` for an unknown kind."""
    set_category_mode(session, user, kind, key, "show" if show else "auto")


def get_category_prefs(
    session: Session,
    store: MatrixStore,
    user: User,
    settings: RecommenderSettings | None = None,
) -> list[CategoryView]:
    """Only the categories that are moved down in the feed right now, decided by the same
    function as the feed (:func:`lowered_categories`). Order: by the rule, then by hand; most
    disliked first within a state. Names in both languages (collections and studios as stored
    from TMDB)."""
    settings = settings or RecommenderSettings()
    data = store.get(user.pool)
    if data.taste is None:
        return []
    matrix, index = with_fresh_row(session, data, user)
    lowered = lowered_categories(session, data, data.taste, matrix[index], user, settings)
    names = _names(session, set(lowered))
    views = []
    for key, item in lowered.items():
        en, ru = names.get(key, (key[1], key[1]))
        views.append(
            CategoryView(
                kind=key[0],
                key=key[1],
                name=en,
                name_ru=ru,
                disliked=item.stat.disliked,
                rated=item.stat.rated,
                state=item.state,
            )
        )
    return sorted(views, key=lambda v: (_STATE_ORDER[v.state], -v.disliked, v.kind, v.key))


CATEGORY_MOVIES_LIMIT = 50


@dataclass(frozen=True)
class CategoryMovie:
    """A movie the user rated that belongs to a category, with the user's rating."""

    movie: Movie
    value: int


def get_category_movies(
    session: Session,
    store: MatrixStore,
    user: User,
    kind: str,
    key: str,
    settings: RecommenderSettings | None = None,
    limit: int = CATEGORY_MOVIES_LIMIT,
) -> list[CategoryMovie] | None:
    """Movies of the category the user rated: dislikes first, then likes, each newest first.

    A movie belongs to the category by the same features as in ``category_stats`` (a studio only
    while recognisable); movies that are not matrix columns are ignored. ``None`` for an unknown
    category (unknown kind, or no such genre / collection / studio / anime key).
    """
    settings = settings or RecommenderSettings()
    if kind not in KINDS or not _names(session, {(kind, key)}).get((kind, key)):
        return None
    taste = (data := store.get(user.pool)).taste
    if taste is None:
        return []
    wanted = (kind, key)
    studio_max = settings.category_thresholds.studio_max_movies
    rows = session.execute(
        select(Rating.movie_id, Rating.value)
        .where(Rating.user_id == user.id)
        .order_by(Rating.created_at.desc(), Rating.id.desc())
    ).all()
    found: list[tuple[int, int]] = []
    for movie_id, value in rows:
        col = bisect_left(data.movie_ids, movie_id)
        if (
            col < len(data.movie_ids)
            and data.movie_ids[col] == movie_id
            and wanted in column_categories(taste, col, studio_max)
        ):
            found.append((movie_id, value))
    found.sort(key=lambda item: item[1] > 0)  # stable: dislikes first, order kept
    found = found[:limit]
    movies = {
        m.id: m for m in session.scalars(select(Movie).where(Movie.id.in_([i for i, _ in found])))
    }
    return [CategoryMovie(movies[i], v) for i, v in found if i in movies]


def _names(session: Session, keys: set[CategoryKey]) -> dict[CategoryKey, tuple[str, str]]:
    """``(English, Russian)`` names; collections and studios are as stored from TMDB."""
    names: dict[CategoryKey, tuple[str, str]] = {}
    ids = {kind: [int(k) for kind_, k in keys if kind_ == kind and k.isdigit()] for kind in KINDS}
    if ids[GENRE_KIND]:
        for genre in session.scalars(select(Genre).where(Genre.id.in_(ids[GENRE_KIND]))):
            names[(GENRE_KIND, str(genre.id))] = (genre.name_en, genre.name_ru)
    if ids[COLLECTION_KIND]:
        for coll in session.scalars(
            select(Collection).where(Collection.id.in_(ids[COLLECTION_KIND]))
        ):
            names[(COLLECTION_KIND, str(coll.id))] = (coll.name, coll.name)
    if ids[STUDIO_KIND]:
        for company in session.scalars(select(Company).where(Company.id.in_(ids[STUDIO_KIND]))):
            names[(STUDIO_KIND, str(company.id))] = (company.name, company.name)
    names[(ANIME_KIND, ANIME_KEY)] = ("Anime", "Аниме")
    return names
