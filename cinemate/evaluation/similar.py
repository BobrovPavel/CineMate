"""Офлайн-проверка списка «похожих по вкусу зрителей» (см. ``recommender/similar_taste.py``)."""

from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

import numpy as np

from cinemate.binarize import Binarizer
from cinemate.movielens import Rating
from cinemate.recommender.matrix import build_matrix
from cinemate.recommender.similar_taste import similar_by_taste


@dataclass(frozen=True)
class SimilarMetrics:
    name: str
    hit_rate: float  # доля пар (фильм, зритель), где в топе есть хотя бы один тестовый лайк
    precision: float  # средняя precision@top_n


@dataclass(frozen=True)
class SimilarEvaluation:
    top_n: int
    n_movies: int  # сколько фильмов-«страниц» проверено
    n_pairs: int  # пар (фильм, зритель с тестовыми лайками)
    rows: list[SimilarMetrics]


def evaluate_similar(
    train: Iterable[Rating],
    test: Iterable[Rating],
    binarizer: Binarizer,
    n_movies: int = 50,
    top_n: int = 10,
    min_support: int = 5,
    pop_exponent: float = 0.25,
    variants: Sequence[tuple[str, float]] = (),
) -> SimilarEvaluation:
    """Попадания топ-``top_n`` «похожих» у зрителей, лайкнувших X, против «просто популярного».

    Матрица строится по ``train``. Фильмы X — ``n_movies`` самых лайкаемых фильмов train
    (страницы, на которые придёт больше всего людей). Для каждого X и каждого зрителя,
    лайкнувшего X в train и имеющего лайки в ``test``, оба списка (без X и без всего, что зритель
    оценил в train) сравниваются с тестовыми лайками. «Просто популярное» — топ по числу лайков.
    ``variants`` — дополнительные пары ``(название, pop_exponent)``, например без поправки.
    """
    built = build_matrix(train, binarizer)
    matrix = built.matrix
    column_of = {m: j for j, m in enumerate(built.movie_ids)}
    test_likes: dict[int, set[int]] = defaultdict(set)
    for r in test:
        if binarizer.binarize(r.score, r.user_id) == 1:
            test_likes[r.user_id].add(r.movie_id)

    likes = np.asarray((matrix > 0).sum(axis=0)).ravel()
    order = sorted(range(len(likes)), key=lambda j: (-likes[j], j))
    popular_ids = [built.movie_ids[j] for j in order]
    seeds = popular_ids[:n_movies]
    csr = matrix.tocsr()

    methods = [(f"similar(a={pop_exponent:g})", pop_exponent), *variants]
    hits = {name: 0 for name, _ in methods} | {"popular": 0}
    prec = {name: 0.0 for name, _ in methods} | {"popular": 0.0}
    pairs = 0
    for x in seeds:
        lists = {
            name: [i.movie_id for i in similar_by_taste(built, x, min_support, s, 10_000).items]
            for name, s in methods
        }
        lists["popular"] = [m for m in popular_ids if m != x]
        column = column_of[x]
        for u in np.flatnonzero((csr[:, column] > 0).toarray().ravel()):
            wanted = test_likes.get(built.user_ids[int(u)])
            if not wanted:
                continue
            seen = {built.movie_ids[j] for j in csr[int(u)].indices}
            pairs += 1
            for name, ranked in lists.items():
                top = [m for m in ranked if m not in seen][:top_n]
                n_hit = sum(1 for m in top if m in wanted)
                hits[name] += n_hit > 0
                prec[name] += n_hit / top_n
    rows = [
        SimilarMetrics(
            name, hits[name] / pairs if pairs else 0.0, prec[name] / pairs if pairs else 0.0
        )
        for name in [*(n for n, _ in methods), "popular"]
    ]
    return SimilarEvaluation(top_n=top_n, n_movies=len(seeds), n_pairs=pairs, rows=rows)


def format_similar_table(result: SimilarEvaluation) -> str:
    lines = [
        f"movies checked: {result.n_movies}, (movie, viewer) pairs: {result.n_pairs}",
        f"{'method':<28}{f'hit_rate@{result.top_n}':>14}{f'precision@{result.top_n}':>16}",
    ]
    for row in result.rows:
        lines.append(f"{row.name:<28}{row.hit_rate:>14.4f}{row.precision:>16.4f}")
    return "\n".join(lines)
