"""«Кому понравился X, тем понравились и эти»: похожие фильмы по оценкам живых зрителей.

Для фильма X берутся зрители, которым он понравился (``+1``). Для каждого другого фильма Y
считается ``support`` (сколько из них поставили Y лайк) и ``share = support / n`` (доля).
Чтобы список не состоял из самых популярных фильмов, ранжирование идёт по
``score = support / likes_Y ** pop_exponent``: ``0`` — просто по числу общих лайков, ``1`` — по
лифту (доле зрителей X среди всех, кому понравился Y); промежуточное значение смягчает
перекос в обе стороны. От шума у редких фильмов защищает ``min_support``.
"""

from dataclasses import dataclass

import numpy as np

from cinemate.recommender.matrix import RatingsMatrix

DEFAULT_MIN_SUPPORT = 5
DEFAULT_POP_EXPONENT = 0.25
DEFAULT_LIMIT = 20


@dataclass(frozen=True)
class SimilarMovie:
    movie_id: int
    support: int  # зрители, которым понравились и X, и этот фильм
    share: float  # support / число зрителей, которым понравился X, 0..1


@dataclass(frozen=True)
class SimilarTaste:
    movie_id: int
    liked_by: int  # сколько зрителей пула поставили X лайк
    items: list[SimilarMovie]


def similar_by_taste(
    data: RatingsMatrix,
    movie_id: int,
    min_support: int = DEFAULT_MIN_SUPPORT,
    pop_exponent: float = DEFAULT_POP_EXPONENT,
    limit: int = DEFAULT_LIMIT,
) -> SimilarTaste:
    """До ``limit`` фильмов, которые нравятся тем, кому понравился ``movie_id``.

    Фильмы, у которых меньше ``min_support`` общих лайков, не попадают в список; сам фильм и
    другие части его коллекции (если в ``data.taste`` есть коллекции) исключены. Порядок: по
    сглаженному лифту, затем по поддержке, затем по id. Неизвестный фильм или нехватка данных
    дают пустой список.
    """
    if min_support < 1:
        raise ValueError("min_support must be >= 1")
    if pop_exponent < 0:
        raise ValueError("pop_exponent must be >= 0")
    try:
        column = data.movie_ids.index(movie_id)
    except ValueError:
        return SimilarTaste(movie_id, 0, [])
    likes = (data.matrix > 0).astype(np.int32).tocsc()
    fans = likes[:, column].nonzero()[0]
    liked_by = int(fans.size)
    if liked_by < min_support or limit <= 0:
        return SimilarTaste(movie_id, liked_by, [])
    support = np.asarray(likes[fans].sum(axis=0)).ravel().astype(np.float64)
    totals = np.asarray(likes.sum(axis=0)).ravel().astype(np.float64)
    score = support / np.maximum(totals, 1.0) ** pop_exponent
    excluded = support < min_support
    excluded[column] = True
    if data.taste is not None and data.taste.collection:
        own = data.taste.collection[column]
        if own is not None:
            excluded |= np.fromiter(
                (c == own for c in data.taste.collection), dtype=bool, count=len(data.movie_ids)
            )
    candidates = np.flatnonzero(~excluded)
    ids = np.asarray(data.movie_ids)
    # score по убыванию, затем поддержка по убыванию, затем id по возрастанию
    order = np.lexsort((ids[candidates], -support[candidates], -score[candidates]))
    chosen = candidates[order][:limit]
    items = [
        SimilarMovie(int(ids[j]), int(support[j]), float(support[j]) / liked_by) for j in chosen
    ]
    return SimilarTaste(movie_id, liked_by, items)
