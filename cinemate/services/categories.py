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
    category_stats,
    column_categories,
    kept_categories,
    triggered_categories,
)
from cinemate.services.recommendations import with_fresh_row

CATEGORY_MODES = ("show", "hide", "auto")


@dataclass(frozen=True)
class CategoryView:
    """A category with the user's counts. ``state`` is ``hidden`` (moved down by the rule),
    ``hidden_manual`` (moved down by the user), ``shown`` (the user overrode the rule) or
    ``kept`` (enough dislikes, but under ``share_percent`` of the ratings: not moved down).
    ``show`` is ``True`` only for ``shown``. ``disliked`` of ``rated`` is the "N of N"."""

    kind: str
    key: str
    name: str
    name_ru: str
    disliked: int
    rated: int
    show: bool
    state: str
    share_percent: int


_STATE_ORDER = {"hidden": 0, "hidden_manual": 1, "shown": 2, "kept": 3}


def set_category_mode(session: Session, user: User, kind: str, key: str, mode: str) -> None:
    """``show`` keeps the category in the feed despite the ratings, ``hide`` moves it down
    whatever the share, ``auto`` removes the override so the rule decides again. Raises
    ``ValueError`` for an unknown kind or mode."""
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
    elif pref.mode != mode:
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
    """Categories moved down by the rule or by the user, those the user overrode and those with
    enough dislikes the share rule keeps. Order: by the rule, by hand, shown by hand, kept; most
    disliked first within a state. Names in both languages (collections and studios as stored
    from TMDB)."""
    settings = settings or RecommenderSettings()
    modes: dict[CategoryKey, str] = {
        (kind, key): mode
        for kind, key, mode in session.execute(
            select(UserCategoryPref.kind, UserCategoryPref.key, UserCategoryPref.mode).where(
                UserCategoryPref.user_id == user.id
            )
        )
    }
    data = store.get(user.pool)
    stats = {}
    states: dict[CategoryKey, str] = {}
    thresholds = settings.category_thresholds
    if data.taste is not None:
        matrix, index = with_fresh_row(session, data, user)
        stats = category_stats(data.taste, matrix[index], thresholds.studio_max_movies)
        if settings.hide_categories:
            for key in triggered_categories(stats, thresholds):
                states[key] = "hidden"
            for key in kept_categories(stats, thresholds):
                states[key] = "kept"
    for key, mode in modes.items():
        if mode == "hide":
            states[key] = "hidden_manual"
        elif mode == "show":
            states[key] = "shown"
    names = _names(session, set(states))
    percent = round(thresholds.min_dislike_share * 100)
    views = []
    for key, state in states.items():
        stat = stats.get(key)
        views.append(
            CategoryView(
                kind=key[0],
                key=key[1],
                name=names.get(key, (key[1], key[1]))[0],
                name_ru=names.get(key, (key[1], key[1]))[1],
                disliked=stat.disliked if stat else 0,
                rated=stat.rated if stat else 0,
                show=state == "shown",
                state=state,
                share_percent=percent,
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
