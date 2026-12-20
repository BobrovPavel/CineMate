"""Похожие по вкусу зрителей фильмы: расчёт по запросу с кешем на фильм и пул."""

import threading

from cinemate.db.matrix_store import MatrixStore
from cinemate.recommender.matrix import RatingsMatrix
from cinemate.recommender.similar_taste import SimilarTaste, likes_csc, similar_by_taste


class _Prepared:
    """Per-matrix data shared by all movies of a pool."""

    def __init__(self, data: RatingsMatrix) -> None:
        self.likes = likes_csc(data)
        self.column_of = {m: j for j, m in enumerate(data.movie_ids)}


class SimilarCache:
    """Кеш :func:`similar_by_taste` на пару (пул, фильм).

    Результаты привязаны к объекту матрицы пула: когда ``MatrixStore`` пересобрал матрицу,
    кеш пула сбрасывается. Весь каталог заранее не считается.
    """

    def __init__(self, min_support: int, pop_exponent: float, limit: int = 20) -> None:
        self._min_support = min_support
        self._pop_exponent = pop_exponent
        self._limit = limit
        self._lock = threading.Lock()
        self._pools: dict[str, tuple[RatingsMatrix, _Prepared, dict[int, SimilarTaste]]] = {}

    def get(self, store: MatrixStore, pool: str, movie_id: int) -> SimilarTaste:
        data = store.get(pool)
        with self._lock:
            held = self._pools.get(pool)
            if held is None or held[0] is not data:
                held = (data, _Prepared(data), {})
                self._pools[pool] = held
            hit = held[2].get(movie_id)
        if hit is not None:
            return hit
        value = similar_by_taste(
            data,
            movie_id,
            self._min_support,
            self._pop_exponent,
            self._limit,
            likes=held[1].likes,
            column_of=held[1].column_of,
        )
        with self._lock:
            held[2][movie_id] = value
        return value
