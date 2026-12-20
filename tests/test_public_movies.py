from fastapi.testclient import TestClient

from cinemate.api.app import create_app
from cinemate.db.models import (
    ExternalRating,
    Movie,
    MovieCredit,
    MovieExternalId,
    Person,
    Rating,
    SeenMark,
    User,
)
from cinemate.services.public_movies import (
    DEFAULT_LIMIT,
    is_public,
    public_limit,
    public_movies,
)


def _movie(id, pop, **kw):
    base = {
        "id": id,
        "tmdb_type": "movie",
        "tmdb_id": 100 + id,
        "title": f"Movie {id}",
        "poster_path": "/p.jpg",
        "overview": "text",
        "tmdb_popularity": pop,
    }
    return Movie(**{**base, **kw})


def _seed(app):
    with app.state.session_factory() as session:
        session.add_all(
            [
                _movie(
                    1,
                    50.0,
                    title="Interstellar",
                    title_ru="Интерстеллар",
                    original_title="Interstellar",
                    year=2014,
                    runtime=169,
                    countries=["US"],
                    imdb_id="tt0816692",
                ),
                _movie(2, 40.0),
                _movie(3, 30.0),
                _movie(4, 99.0, poster_path=None),
                _movie(5, 99.0, overview="  "),
                _movie(6, 99.0, tmdb_id=None, tmdb_type=None),
                Person(id=1, name="Nolan"),
                Person(id=2, name="McConaughey"),
            ]
        )
        session.flush()
        session.add_all(
            [
                MovieCredit(movie_id=1, person_id=1, role="director", ord=0),
                MovieCredit(movie_id=1, person_id=2, role="cast", ord=0, character="Cooper"),
                ExternalRating(movie_id=1, source="imdb", value=8.7, votes=2000000),
                ExternalRating(movie_id=1, source="kinopoisk", value=8.6, votes=900000),
                MovieExternalId(source="kinopoisk", external_id="258687", movie_id=1),
                MovieExternalId(source="wikidata", external_id="Q13417189", movie_id=1),
            ]
        )
        users = [User(is_synthetic=True, pool="ru") for _ in range(10)]
        session.add_all(users)
        session.flush()
        for i, u in enumerate(users):
            session.add(Rating(user_id=u.id, movie_id=1, value=1 if i < 9 else -1))
            session.add(SeenMark(user_id=u.id, movie_id=2, type="want"))
        session.commit()


def _client(monkeypatch, limit="2"):
    monkeypatch.setenv("PUBLIC_MOVIES_LIMIT", limit)
    app = create_app("sqlite:///:memory:", warm_matrices=False)
    _seed(app)
    return TestClient(app)


def test_public_set_rule(monkeypatch):
    app = create_app("sqlite:///:memory:", warm_matrices=False)
    _seed(app)
    with app.state.session_factory() as session:
        assert [m.id for m in public_movies(session, 2)] == [1, 2]
        assert [m.id for m in public_movies(session, 100)] == [1, 2, 3]  # 4, 5, 6 not eligible
        by_id = {m.id: m for m in session.query(Movie)}
        assert is_public(session, by_id[1], 2) and is_public(session, by_id[2], 2)
        assert not is_public(session, by_id[3], 2)  # beyond the limit
        assert not is_public(session, by_id[4], 100)  # no poster
        assert not is_public(session, by_id[5], 100)  # blank overview
        assert not is_public(session, by_id[6], 100)  # no TMDB pair
        assert not is_public(session, by_id[1], 0)


def test_limit_setting():
    assert public_limit({}) == DEFAULT_LIMIT
    assert public_limit({"PUBLIC_MOVIES_LIMIT": "5"}) == 5
    for bad in ("x", "-1"):
        try:
            public_limit({"PUBLIC_MOVIES_LIMIT": bad})
        except ValueError as exc:
            assert "PUBLIC_MOVIES_LIMIT" in str(exc)
        else:
            raise AssertionError("expected ValueError")


def test_api_without_session(monkeypatch):
    with _client(monkeypatch) as client:
        response = client.get("/api/public/movies/1?lang=en")
        body = response.json()
        assert response.status_code == 200
        assert "cinemate_session" not in client.cookies
    assert body["public"] is True
    assert body["title"] == "Interstellar" and body["year"] == 2014
    assert body["directors"] == [{"id": 1, "name": "Nolan"}]
    assert body["cast"] == [{"id": 2, "name": "McConaughey"}]
    assert body["imdb_id"] == "tt0816692" and body["wikidata_id"] == "Q13417189"
    assert body["tmdb_url"] == "https://www.themoviedb.org/movie/101"
    # no personal fields at all
    assert not {"user_value", "user_mark", "user_id"} & set(body)


def test_kinopoisk_only_for_ru(monkeypatch):
    with _client(monkeypatch) as client:
        en = client.get("/api/public/movies/1?lang=en").json()
        ru = client.get("/api/public/movies/1?lang=ru").json()
    assert [r["source"] for r in en["ratings"]] == ["imdb"]
    assert [r["source"] for r in ru["ratings"]] == ["kinopoisk", "imdb", "cinemate"]
    assert ru["title"] == "Интерстеллар" and ru["second_title"] == "Interstellar"
    # our rating comes from the pool of the page language: ten ru users, nine likes
    assert ru["cinemate"] == {"like_percent": 90.0, "ratings_count": 10}
    assert en["cinemate"] is None


def test_not_public_and_missing(monkeypatch):
    with _client(monkeypatch) as client:
        assert client.get("/api/public/movies/3?lang=en").json()["public"] is False
        assert client.get("/api/public/movies/999?lang=en").status_code == 404
        assert client.get("/api/public/movies/1?lang=de").status_code == 422


def test_sitemap_list(monkeypatch):
    with _client(monkeypatch) as client:
        body = client.get("/api/public/sitemap/movies").json()
        assert [i["id"] for i in body] == [1, 2]
        assert body[0]["title"] == "Interstellar"
        assert [i["id"] for i in client.get("/api/public/sitemap/movies?limit=1").json()] == [1]


def test_names_endpoint(monkeypatch):
    with _client(monkeypatch) as client:
        assert client.get("/api/public/movies/1/names").json() == {
            "id": 1,
            "public": True,
            "title": "Interstellar",
            "original_title": "Interstellar",
        }
        assert client.get("/api/public/movies/999/names").status_code == 404
