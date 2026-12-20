import numpy as np
from fastapi.testclient import TestClient
from scipy.sparse import csr_matrix

from cinemate.api.app import create_app
from cinemate.config import RecommenderSettings
from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import Collection, Movie, Rating, User
from cinemate.recommender.matrix import RatingsMatrix
from cinemate.recommender.similar_taste import similar_by_taste
from cinemate.recommender.taste import TasteData
from cinemate.services.similar import SimilarCache


def _data(rows, collection=None):
    """``rows``: list of dicts {movie_id: +1/-1}; columns are the sorted movie ids."""
    movie_ids = sorted({m for row in rows for m in row})
    dense = np.zeros((len(rows), len(movie_ids)), dtype=np.int8)
    for u, row in enumerate(rows):
        for m, v in row.items():
            dense[u, movie_ids.index(m)] = v
    taste = None
    if collection is not None:
        taste = TasteData(
            groups=[],
            base={},
            primary_genre=[],
            collection=[collection.get(m) for m in movie_ids],
        )
    return RatingsMatrix(
        matrix=csr_matrix(dense), user_ids=list(range(len(rows))), movie_ids=movie_ids, taste=taste
    )


def _fans(n, extra):
    return [{1: 1, **extra} for _ in range(n)]


def test_shares_and_support():
    # 4 fans of 1: 3 liked 2, 1 liked 3; movie 3 is also liked by 6 who never saw 1
    rows = _fans(3, {2: 1}) + [{1: 1, 3: 1}] + [{3: 1}] * 6
    result = similar_by_taste(_data(rows), 1, min_support=1, pop_exponent=0)
    assert result.liked_by == 4
    by_id = {i.movie_id: i for i in result.items}
    assert by_id[2].support == 3 and by_id[2].share == 0.75
    assert by_id[3].support == 1 and by_id[3].share == 0.25
    assert 1 not in by_id


def test_min_support_filters_rare_overlaps():
    rows = _fans(3, {2: 1}) + [{1: 1, 3: 1}]
    result = similar_by_taste(_data(rows), 1, min_support=2)
    assert [i.movie_id for i in result.items] == [2]


def test_dislikes_do_not_count_as_likes():
    rows = _fans(3, {2: -1})
    assert similar_by_taste(_data(rows), 1, min_support=1).items == []


def test_popularity_correction_prefers_niche_over_blockbuster():
    # movie 2 is liked by everybody, movie 3 only by the fans of 1
    fans = _fans(5, {2: 1, 3: 1}) + [{1: 1, 2: 1}]
    crowd = [{2: 1}] * 50
    data = _data(fans + crowd)
    assert [i.movie_id for i in similar_by_taste(data, 1, 5, pop_exponent=1).items] == [3, 2]
    # without the correction (exponent 0 leaves the plain ordering by support)
    plain = similar_by_taste(data, 1, 5, pop_exponent=0)
    assert [i.movie_id for i in plain.items] == [2, 3]


def test_excludes_the_movie_and_its_franchise():
    rows = _fans(5, {2: 1, 3: 1, 4: 1})
    data = _data(rows, collection={1: 7, 2: 7, 3: 8})
    ids = [i.movie_id for i in similar_by_taste(data, 1, 1).items]
    assert ids == [3, 4]  # 2 is another part of collection 7


def test_limit_and_ordering_ties_by_id():
    rows = _fans(5, {m: 1 for m in range(2, 8)})
    result = similar_by_taste(_data(rows), 1, 1, limit=3)
    assert [i.movie_id for i in result.items] == [2, 3, 4]


def test_small_data_gives_empty_list():
    data = _data(_fans(3, {2: 1}))
    assert similar_by_taste(data, 1, min_support=5).items == []
    assert similar_by_taste(data, 1, min_support=5).liked_by == 3
    assert similar_by_taste(data, 999).items == []
    assert similar_by_taste(_data([]), 1).items == []


def _seed(app):
    with app.state.session_factory() as session:
        session.add(Collection(id=1, name="Saga"))
        session.add_all(
            [
                Movie(id=1, title="Base", title_ru="Основа", year=2000, poster_path="/1.jpg"),
                Movie(id=2, title="Sequel", collection_id=1),
                Movie(id=3, title="Niche", title_ru="Нишевый", year=2010),
                Movie(id=4, title="Lonely"),
            ]
        )
        session.flush()
        session.get(Movie, 1).collection_id = 1
        users = [User(is_synthetic=True, pool="ru") for _ in range(6)]
        world = [User(is_synthetic=True, pool="world") for _ in range(2)]
        session.add_all(users + world)
        session.flush()
        for u in users:
            for m in (1, 2, 3):
                session.add(Rating(user_id=u.id, movie_id=m, value=1))
        session.add(Rating(user_id=users[0].id, movie_id=4, value=1))
        for u in world:
            session.add(Rating(user_id=u.id, movie_id=1, value=1))
            session.add(Rating(user_id=u.id, movie_id=3, value=1))
        session.commit()


def _app(min_support=5):
    app = create_app(
        "sqlite:///:memory:",
        recommender_settings=RecommenderSettings(similar_min_support=min_support),
    )
    _seed(app)
    return app


def test_api_without_session_by_language_pool():
    with TestClient(_app()) as client:
        ru = client.get("/api/public/movies/1/similar?lang=ru")
        world = client.get("/api/public/movies/1/similar?lang=en")
        default = client.get("/api/public/movies/1/similar", headers={"accept-language": "ru"})
    assert ru.status_code == 200
    body = ru.json()
    assert body["liked_by"] == 6
    # movie 2 is another part of the franchise; 4 has one common like only
    assert [i["movie_id"] for i in body["items"]] == [3]
    item = body["items"][0]
    assert item["percent"] == 100 and item["viewers"] == 6
    assert item["title_ru"] == "Нишевый" and item["year"] == 2010
    assert default.json() == body
    # the world pool has two fans only: below the support threshold, empty list, not an error
    assert world.status_code == 200
    assert world.json() == {"movie_id": 1, "liked_by": 2, "items": []}
    assert "cinemate_session" not in client.cookies


def test_api_unknown_movie_and_bad_language():
    with TestClient(_app()) as client:
        assert client.get("/api/public/movies/999/similar?lang=ru").status_code == 404
        assert client.get("/api/public/movies/1/similar?lang=de").status_code == 422


def test_settings_from_env():
    s = RecommenderSettings.from_env(
        {"REC_SIMILAR_MIN_SUPPORT": "9", "REC_SIMILAR_POP_EXPONENT": "3"}
    )
    assert (s.similar_min_support, s.similar_pop_exponent) == (9, 3.0)


def test_cache_per_movie_and_dropped_on_matrix_rebuild():
    app = _app()
    store: MatrixStore = app.state.matrix_store
    cache = SimilarCache(min_support=5, pop_exponent=0.25)
    first = cache.get(store, "ru", 1)
    assert cache.get(store, "ru", 1) is first  # served from the cache
    assert cache.get(store, "ru", 3) is not first
    with app.state.session_factory() as session:
        session.add(Rating(user_id=2, movie_id=4, value=1))
        session.commit()
    assert cache.get(store, "ru", 1) is first  # matrix unchanged: still cached
    store.rebuild_now("ru")
    assert cache.get(store, "ru", 1) is not first  # rebuilt matrix: recomputed
