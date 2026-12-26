"""Recommendations for a database user: movies, scores and honest explanations.

No web framework is used here. The session is only read from.
"""

import random
from bisect import bisect_left
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Literal

import numpy as np
from scipy.sparse import csr_matrix, vstack
from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.config import RecommenderSettings
from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import (
    Collection,
    Genre,
    Movie,
    Rating,
    SeenMark,
    User,
    UserCategoryPref,
)
from cinemate.recommender.categories import (
    CategoryKey,
    CategoryStats,
    category_stats,
    column_categories,
    demote,
    dislike_similarity,
    disliked_columns,
    shown_taste_features,
    triggered_categories,
)
from cinemate.recommender.explain import Twin, explain
from cinemate.recommender.franchise import FranchiseInfo, collapse_franchises
from cinemate.recommender.matrix import RatingsMatrix
from cinemate.recommender.similarity import find_neighbors
from cinemate.recommender.strategy import recommend_with_strategy
from cinemate.recommender.taste import (
    ANIMATION,
    CANDIDATES,
    DECADE,
    GENRE,
    LANGUAGE,
    TYPE,
    FeatureKey,
    TasteData,
    diversify_candidates,
    rerank_candidates,
    taste_reason,
)
from cinemate.services.feed_filters import FeedFilters, allowed_mask

# Taste features worth telling the user about: type, decade and language would be
# the same line under almost every movie.
REASON_KINDS = (GENRE, ANIMATION)

# Marks that remove a movie from the results; ``not_seen`` is only a signal (VISION.md).
EXCLUDING_MARKS = ("watched", "not_interested", "want")


@dataclass(frozen=True)
class TasteReason:
    """The taste feature behind a recommendation: ``kind`` (genre, type, animation, decade,
    language), its ``id`` as text and its ``name`` in English and Russian (the client picks)."""

    kind: str
    id: str
    name: str
    name_ru: str


@dataclass(frozen=True)
class CollectionCard:
    """The franchise of a recommended movie: its ``name``, number of ``parts`` and ``unseen`` ones.

    ``mode`` is ``first``, ``next`` or ``best`` (see :class:`FranchiseInfo`); for ``next``
    ``rated_parts`` are the numbers of the parts the user has seen.
    """

    id: int
    name: str
    parts: int
    unseen: int
    mode: str = "best"
    rated_parts: tuple[int, ...] = ()


@dataclass(frozen=True)
class RecommendedMovie:
    """A recommended movie with its score and explanation.

    For the fallback strategy ``liked_by`` is 0, ``because_of`` is empty and there is no
    ``because_taste``. ``score`` is the CF score; the order may differ because of the taste.
    """

    movie: Movie
    score: float
    liked_by: int = 0
    because_of: list[Movie] = field(default_factory=list)
    because_taste: TasteReason | None = None
    twin: Twin | None = None
    collection: CollectionCard | None = None


@dataclass(frozen=True)
class RecommendationsResult:
    strategy: Literal["collaborative", "fallback"]
    items: list[RecommendedMovie]


_TYPE_NAMES = {"movie": ("фильмы", "movies"), "tv": ("сериалы", "TV shows")}
_ANIMATION_NAMES = {"animation": ("Мультфильмы", "animation"), "anime": ("Аниме", "anime")}
# language code -> (Russian prepositional form, English name)
_LANGUAGE_NAMES = {
    "en": ("английском", "English"),
    "ru": ("русском", "Russian"),
    "ja": ("японском", "Japanese"),
    "ko": ("корейском", "Korean"),
    "fr": ("французском", "French"),
    "de": ("немецком", "German"),
    "es": ("испанском", "Spanish"),
    "it": ("итальянском", "Italian"),
    "zh": ("китайском", "Chinese"),
    "hi": ("хинди", "Hindi"),
}


def _reason_name(
    key: FeatureKey, genre_names: dict[int, tuple[str, str]]
) -> tuple[str, str] | None:
    """Display name of a taste feature as ``(English, Russian)``; ``None`` if unknown."""
    kind, ident = key
    if kind == GENRE:
        return genre_names.get(int(ident))
    if kind == TYPE:
        names = _TYPE_NAMES.get(str(ident))
    elif kind == ANIMATION:
        names = _ANIMATION_NAMES.get(str(ident))
    elif kind == DECADE:
        return f"movies of the {ident}s", f"фильмы {ident}-х"
    elif kind == LANGUAGE:
        found = _LANGUAGE_NAMES.get(str(ident))
        if found is None:
            return None
        return f"movies in {found[1]}", f"фильмы на {found[0]}"
    else:
        return None
    return (names[1], names[0]) if names else None


@dataclass(frozen=True)
class LoweredCategory:
    """A category moved down in the feed: ``state`` is ``hidden`` (the rule) or
    ``hidden_manual`` (the user), ``stat`` the user's counts the rule saw."""

    state: Literal["hidden", "hidden_manual"]
    stat: CategoryStats


def _utc(moment: datetime) -> datetime:
    return moment if moment.tzinfo else moment.replace(tzinfo=UTC)


def lowered_categories(
    session: Session,
    data: RatingsMatrix,
    taste: TasteData,
    row: csr_matrix,
    user: User,
    settings: RecommenderSettings,
) -> dict[CategoryKey, LoweredCategory]:
    """The categories moved down for ``user``: the one place the feed and the profile list use.

    By hand (``hide`` override) always; by the rule when dislikes reach the threshold of the kind
    and make ``min_dislike_share`` of the ratings in it, unless the user returned the category
    (``show`` override). A returned category is counted anew: only ratings made after the return
    (``ratings.created_at`` later than ``user_category_prefs.updated_at``) count, so enough new
    dislikes lower it again. ``row`` is the user's matrix row (see :func:`with_fresh_row`).
    """
    prefs = {
        (kind, key): (mode, _utc(updated))
        for kind, key, mode, updated in session.execute(
            select(
                UserCategoryPref.kind,
                UserCategoryPref.key,
                UserCategoryPref.mode,
                UserCategoryPref.updated_at,
            ).where(UserCategoryPref.user_id == user.id)
        )
    }
    thresholds = settings.category_thresholds
    studio_max = thresholds.studio_max_movies
    stats = category_stats(taste, row, studio_max)
    lowered: dict[CategoryKey, LoweredCategory] = {}
    if settings.hide_categories:
        returned = {key: at for key, (mode, at) in prefs.items() if mode == "show"}
        for key in triggered_categories(
            {k: v for k, v in stats.items() if k not in returned}, thresholds
        ):
            lowered[key] = LoweredCategory("hidden", stats[key])
        if returned:
            rated = [
                (bisect_left(data.movie_ids, movie_id), movie_id, value, _utc(created))
                for movie_id, value, created in session.execute(
                    select(Rating.movie_id, Rating.value, Rating.created_at).where(
                        Rating.user_id == user.id, Rating.created_at.is_not(None)
                    )
                )
            ]
            for key, at in returned.items():
                columns = [
                    (col, value)
                    for col, movie_id, value, created in rated
                    if created > at
                    and col < len(data.movie_ids)
                    and data.movie_ids[col] == movie_id
                ]
                fresh = csr_matrix(
                    (
                        np.array([v for _, v in columns], dtype=row.dtype),
                        (np.zeros(len(columns), dtype=int), np.array([c for c, _ in columns])),
                    ),
                    shape=row.shape,
                )
                since = category_stats(taste, fresh, studio_max)
                if key in triggered_categories(
                    {key: since[key]} if key in since else {}, thresholds
                ):
                    lowered[key] = LoweredCategory("hidden", since[key])
    for key, (mode, _) in prefs.items():
        if mode == "hide":
            lowered[key] = LoweredCategory("hidden_manual", stats.get(key, CategoryStats()))
    return lowered


def with_fresh_row(session: Session, data: RatingsMatrix, user: User) -> tuple[csr_matrix, int]:
    """Return the cached matrix with ``user``'s row taken from the database, and its index.

    The cached matrix may be older than the user's latest ratings. The row is replaced (or
    appended for a user absent from the matrix); ratings of movies that are not matrix columns
    are ignored. The cached matrix itself is never modified. When the row differs from the cache
    (the user rated since the last rebuild, or is new) the matrix is copied, which is O(nnz).
    """
    matrix = data.matrix
    cols: list[int] = []
    values: list[int] = []
    for movie_id, value in session.execute(
        select(Rating.movie_id, Rating.value).where(Rating.user_id == user.id)
    ):
        col = bisect_left(data.movie_ids, movie_id)
        if col < len(data.movie_ids) and data.movie_ids[col] == movie_id:
            cols.append(col)
            values.append(value)
    fresh = csr_matrix(
        (
            np.array(values, dtype=matrix.dtype),
            (np.zeros(len(cols), dtype=int), np.array(cols, dtype=int)),
        ),
        shape=(1, matrix.shape[1]),
    )

    row = bisect_left(data.user_ids, user.id)
    if row < len(data.user_ids) and data.user_ids[row] == user.id:
        if (matrix[row] != fresh).nnz == 0:
            return matrix, row
        parts = [matrix[:row], fresh, matrix[row + 1 :]]
        return vstack(parts).tocsr(), row
    return vstack([matrix, fresh]).tocsr(), matrix.shape[0]


def _card(info: FranchiseInfo | None, names: dict[int, str]) -> CollectionCard | None:
    if info is None or info.collection_id not in names:
        return None
    return CollectionCard(
        id=info.collection_id,
        name=names[info.collection_id],
        parts=info.parts,
        unseen=info.unseen,
        mode=info.mode,
        rated_parts=info.rated_parts,
    )


def _collapse(
    session: Session,
    data: RatingsMatrix,
    collection_of: list[int | None],
    candidates: list[tuple[int, float]],
    user_id: int,
    excluded_ids: set[int],
) -> tuple[list[tuple[int, float]], dict[int, FranchiseInfo]]:
    """One part per franchise among ``candidates`` (columns); returns them with the cards' info.

    Parts are the catalogue's movies of the collection ordered by (year, id); the user has seen
    the ones they rated or marked ``watched`` / ``not_interested``. Only movies that are matrix
    columns can be picked as the representative.
    """
    colls = {c for j, _ in candidates if (c := collection_of[j]) is not None}
    if not colls:
        return candidates, {}
    parts: dict[int, list[int]] = {c: [] for c in colls}
    for movie_id, coll in session.execute(
        select(Movie.id, Movie.collection_id)
        .where(Movie.collection_id.in_(colls))
        .order_by(Movie.year.is_(None), Movie.year, Movie.id)
    ):
        parts[coll].append(movie_id)
    rated = {
        movie_id: value
        for movie_id, value in session.execute(
            select(Rating.movie_id, Rating.value).where(
                Rating.user_id == user_id,
                Rating.movie_id.in_([m for ids in parts.values() for m in ids]),
            )
        )
    }
    seen = set(rated) | excluded_ids
    liked = {m for m, v in rated.items() if v > 0}
    columns = {movie_id: j for j, movie_id in enumerate(data.movie_ids)}
    keyed = [(data.movie_ids[j], score) for j, score in candidates]
    collapsed = collapse_franchises(
        keyed,
        lambda m: collection_of[columns[m]],
        lambda c: parts[c],
        seen,
        liked,
        selectable=lambda m: m in columns,
    )
    franchises = {columns[m]: info for m, _, info in collapsed if info is not None}
    return [(columns[m], score) for m, score, _ in collapsed], franchises


def _columns_of(movie_ids: list[int], wanted: set[int], rated: set[int]) -> list[int]:
    """Matrix columns of the ``wanted`` movies that are in the matrix and not rated."""
    columns = []
    for movie_id in wanted:
        j = bisect_left(movie_ids, movie_id)
        if j < len(movie_ids) and movie_ids[j] == movie_id and j not in rated:
            columns.append(j)
    return columns


def get_recommendations(
    session: Session,
    store: MatrixStore,
    user: User,
    limit: int = 20,
    rng: random.Random | None = None,
    settings: RecommenderSettings | None = None,
    filters: FeedFilters | None = None,
) -> RecommendationsResult:
    """Recommend up to ``limit`` movies to ``user`` using the matrix cached in ``store``.

    The user's own row is read from the database, so their latest ratings count immediately;
    other users' ratings arrive with the store's next background rebuild.

    ``settings`` defaults to :class:`RecommenderSettings` defaults.

    A user absent from the matrix gets the fallback. Movies marked ``watched`` or
    ``not_interested`` are excluded; ``not_seen`` does not exclude. Collaborative items carry
    ``liked_by`` and up to 3 ``because_of`` movies; fallback items carry neither.

    With ``settings.taste_weight`` > 0 the collaborative strategy takes up to ``CANDIDATES``
    candidates, re-ranks them by ``z(cf) + weight * z(taste)`` (the taste profile comes from the
    user's ratings, ``not_interested`` marks and the "Буду смотреть" list over the features
    cached in the store), limits
    genre and franchise runs and cuts the list to ``limit``. ``because_taste`` names the
    feature behind the movie when the profile is sure about it (in both languages).

    ``filters`` (see :class:`FeedFilters`) narrow the candidates *before* the list is cut to
    ``CANDIDATES`` / ``limit``; order and explanations inside the filter are those of the usual
    feed. If fewer than 10 personal items pass, the list is topped up with popular movies of the
    same filter.
    """
    settings = settings or RecommenderSettings()
    if limit <= 0:
        return RecommendationsResult(strategy="fallback", items=[])

    data = store.get(user.pool)
    matrix, user_index = with_fresh_row(session, data, user)

    marks = session.execute(
        select(SeenMark.movie_id, SeenMark.type).where(
            SeenMark.user_id == user.id, SeenMark.type.in_(EXCLUDING_MARKS)
        )
    ).all()
    excluded_ids = {movie_id for movie_id, _ in marks}
    not_interested_ids = {movie_id for movie_id, mark in marks if mark == "not_interested"}
    want_ids = {movie_id for movie_id, mark in marks if mark == "want"}
    excluded_cols = {i for i, movie_id in enumerate(data.movie_ids) if movie_id in excluded_ids}

    neighbors = None
    if settings.blend_full_at <= 0 and int((matrix[user_index].data != 0).sum()) >= (
        settings.min_user_ratings
    ):
        # shared by the scoring and the explanations: the search is the costly step
        neighbors = find_neighbors(
            matrix,
            user_index,
            k=settings.k,
            min_overlap=settings.min_overlap,
            significance=settings.significance,
        )

    taste = data.taste
    row = matrix[user_index]
    hidden: set[CategoryKey] = set()
    shown: set[CategoryKey] = set()
    if taste is not None:
        lowered = lowered_categories(session, data, taste, row, user, settings)
        hidden = set(lowered)
    shown = {
        (kind, key)
        for kind, key, mode in session.execute(
            select(UserCategoryPref.kind, UserCategoryPref.key, UserCategoryPref.mode).where(
                UserCategoryPref.user_id == user.id
            )
        )
        if mode == "show"
    }
    disliked_cols = disliked_columns(row)
    penalty_on = (
        settings.dislike_item_weight > 0
        and bool(disliked_cols)
        and row.nnz >= settings.dislike_item_min_ratings
    )
    rerank_on = taste is not None and (settings.taste_weight > 0 or penalty_on)
    # Over-fetch so that filtering excluded movies still leaves ``limit`` items.
    collapse_on = taste is not None and any(c is not None for c in taste.collection)
    wanted = max(limit, CANDIDATES) if rerank_on or hidden or collapse_on else limit
    allowed = None
    if filters is not None and filters.active:
        allowed = allowed_mask(session, data, filters)
        allowed[list(excluded_cols)] = False
    rec = recommend_with_strategy(
        matrix,
        user_index,
        n=wanted + len(excluded_cols),
        k=settings.k,
        min_overlap=settings.min_overlap,
        lam=settings.lam,
        pop_penalty=settings.pop_penalty,
        significance=settings.significance,
        sim_power=settings.sim_power,
        shrink=settings.shrink,
        mass_lambda=settings.mass_lambda,
        min_user_ratings=settings.min_user_ratings,
        fallback_pool_factor=settings.fallback_pool_factor,
        blend_full_at=settings.blend_full_at,
        rng=rng,
        neighbors=neighbors,
        allowed=allowed,
    )
    candidates = [(j, s) for j, s in rec.items if j not in excluded_cols][:wanted]

    profile = None
    if rerank_on and taste is not None and rec.strategy == "collaborative" and candidates:
        rated = set(row.indices.tolist())
        candidates, profile = rerank_candidates(
            taste,
            row,
            candidates,
            settings.taste_weight,
            settings.taste_interest_weight,
            not_interested=_columns_of(data.movie_ids, not_interested_ids, rated),
            want=_columns_of(data.movie_ids, want_ids, rated),
            want_weight=settings.want_weight,
            penalties=dislike_similarity(matrix, [j for j, _ in candidates], disliked_cols)
            if penalty_on
            else None,
            penalty_weight=settings.dislike_item_weight,
            non_negative=shown_taste_features(shown),
            limit_runs=False,
        )
    if hidden and taste is not None:
        studio_max = settings.hide_studio_max_movies
        candidates = demote(
            candidates,
            lambda c: any(key in hidden for key in column_categories(taste, c[0], studio_max)),
        )
    franchises: dict[int, FranchiseInfo] = {}
    if collapse_on and taste is not None:
        candidates, franchises = _collapse(
            session, data, taste.collection, candidates, user.id, excluded_ids
        )
    if profile is not None and taste is not None:
        candidates = diversify_candidates(taste, candidates)
    picked = candidates[:limit]

    if rec.strategy != "collaborative":
        neighbors = []
    elif neighbors is None:
        neighbors = find_neighbors(
            matrix,
            user_index,
            k=settings.k,
            min_overlap=settings.min_overlap,
            significance=settings.significance,
        )
    liked_cache: dict[int, set[int]] = {}
    explanations = {
        j: explain(matrix, user_index, j, neighbors, settings.sim_power, liked_cache)
        for j, _ in picked
    }

    needed = {data.movie_ids[j] for j, _ in picked}
    for exp in explanations.values():
        needed.update(data.movie_ids[b] for b in exp.because_of)
    movies = {m.id: m for m in session.scalars(select(Movie).where(Movie.id.in_(needed)))}

    reasons: dict[int, TasteReason] = {}
    if profile is not None and taste is not None and settings.taste_weight > 0:
        genre_names = {g.id: (g.name_en, g.name_ru) for g in session.scalars(select(Genre))}
        for j, _ in picked:
            key = taste_reason(profile, taste.groups[j], kinds=REASON_KINDS)
            name = _reason_name(key, genre_names) if key else None
            if key and name:
                reasons[j] = TasteReason(kind=key[0], id=str(key[1]), name=name[0], name_ru=name[1])

    collection_names = {
        c.id: c.name
        for c in session.scalars(
            select(Collection).where(
                Collection.id.in_({f.collection_id for f in franchises.values()})
            )
        )
    }

    items = [
        RecommendedMovie(
            movie=movies[data.movie_ids[j]],
            score=score,
            liked_by=explanations[j].liked_by if neighbors else 0,
            because_of=[movies[data.movie_ids[b]] for b in explanations[j].because_of]
            if neighbors
            else [],
            because_taste=reasons.get(j),
            twin=explanations[j].twin if neighbors else None,
            collection=_card(franchises.get(j), collection_names),
        )
        for j, score in picked
    ]
    return RecommendationsResult(strategy=rec.strategy, items=items)
