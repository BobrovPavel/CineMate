"""Похожие по вкусу зрителей фильмы: расчёт по запросу с кешем на фильм и пул."""

import threading

from cinemate.db.matrix_store import MatrixStore
from cinemate.recommender.matrix import RatingsMatrix
from cinemate.recommender.similar_taste import SimilarTaste, similar_by_taste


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
        self._pools: dict[str, tuple[RatingsMatrix, dict[int, SimilarTaste]]] = {}

    def get(self, store: MatrixStore, pool: str, movie_id: int) -> SimilarTaste:
        data = store.get(pool)
        with self._lock:
            held = self._pools.get(pool)
            if held is None or held[0] is not data:
                held = (data, {})
                self._pools[pool] = held
            hit = held[1].get(movie_id)
        if hit is not None:
            return hit
        value = similar_by_taste(data, movie_id, self._min_support, self._pop_exponent, self._limit)
        with self._lock:
            held[1][movie_id] = value
        return value
