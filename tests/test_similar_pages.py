import pytest
from fastapi.testclient import TestClient

from cinemate.api.app import create_app
from cinemate.db.models import ExternalRating, Movie, Rating, User
from cinemate.services.similar_pages import (
    DEFAULT_LIMIT,
    DEFAULT_MIN_ITEMS,
    similar_min_items,
    similar_pages_limit,
)

LIKED = [2, 3, 4]  # movies liked together with movie 1 (movie 5 has no likes at all)


def _client(monkeypatch, *, pages_limit="2", min_items="3", public_limit="10"):
    monkeypatch.setenv("PUBLIC_MOVIES_LIMIT", public_limit)
    monkeypatch.setenv("SIMILAR_PAGES_LIMIT", pages_limit)
    monkeypatch.setenv("SIMILAR_PAGE_MIN_ITEMS", min_items)
    app = create_app("sqlite:///:memory:", warm_matrices=False)
    with app.state.session_factory() as session:
        for i in range(1, 7):
            session.add(
                Movie(
                    id=i,
                    tmdb_type="movie",
                    tmdb_id=100 + i,
                    title=f"Movie {i}",
                    title_ru=f"Фильм {i}",
                    poster_path="/p.jpg",
                    overview="text",
                    tmdb_popularity=100.0 - i,
                    year=2000 + i,
                )
            )
        session.add_all(
            [
                ExternalRating(movie_id=2, source="imdb", value=8.0, votes=100),
                ExternalRating(movie_id=2, source="kinopoisk", value=7.5, votes=100),
            ]
        )
        session.flush()
        for pool in ("ru", "world"):
            for _ in range(6):
                user = User(is_synthetic=True, pool=pool)
                session.add(user)
                session.flush()
                for movie_id in [1, *LIKED]:
                    session.add(Rating(user_id=user.id, movie_id=movie_id, value=1))
        # the second-ranked page candidate has data in the world pool only
        for _ in range(6):
            user = User(is_synthetic=True, pool="world")
            session.add(user)
            session.flush()
            for movie_id in [6, 2, 3, 4]:
                session.add(Rating(user_id=user.id, movie_id=movie_id, value=1))
        session.commit()
    return TestClient(app)


def test_settings():
    assert similar_pages_limit({}) == DEFAULT_LIMIT
    assert similar_min_items({}) == DEFAULT_MIN_ITEMS
    assert similar_pages_limit({"SIMILAR_PAGES_LIMIT": "0"}) == 0
    assert similar_min_items({"SIMILAR_PAGE_MIN_ITEMS": "4"}) == 4
    with pytest.raises(ValueError, match="SIMILAR_PAGES_LIMIT"):
        similar_pages_limit({"SIMILAR_PAGES_LIMIT": "-1"})
    with pytest.raises(ValueError, match="SIMILAR_PAGE_MIN_ITEMS"):
        similar_min_items({"SIMILAR_PAGE_MIN_ITEMS": "0"})
    with pytest.raises(ValueError, match="SIMILAR_PAGE_MIN_ITEMS"):
        similar_min_items({"SIMILAR_PAGE_MIN_ITEMS": "x"})


def test_page_without_cookie_in_both_languages(monkeypatch):
    with _client(monkeypatch) as client:
        en = client.get("/api/public/movies/1/similar-page?lang=en")
        ru = client.get("/api/public/movies/1/similar-page?lang=ru")
        assert "cinemate_session" not in client.cookies
    assert en.status_code == ru.status_code == 200
    body = en.json()
    assert body["title"] == "Movie 1" and body["liked_by"] == 6
    assert [i["id"] for i in body["items"]] == LIKED
    assert all(i["percent"] == 100 and i["viewers"] == 6 for i in body["items"])
    assert ru.json()["title"] == "Фильм 1"
    # a link to an item's own page only where that page exists (limit 2: movies 1 and 2)
    assert {i["id"]: i["similar_page"] for i in body["items"]} == {2: True, 3: False, 4: False}


def test_kinopoisk_only_in_ru(monkeypatch):
    with _client(monkeypatch) as client:
        en = client.get("/api/public/movies/1/similar-page?lang=en").json()
        ru = client.get("/api/public/movies/1/similar-page?lang=ru").json()
    sources = lambda page: {  # noqa: E731
        i["id"]: [r["source"] for r in i["ratings"]] for i in page["items"]
    }
    assert sources(en)[2] == ["imdb"]
    assert sources(ru)[2] == ["kinopoisk", "imdb"]


def test_no_data_is_404(monkeypatch):
    with _client(monkeypatch) as client:
        assert (
            client.get("/api/public/movies/5/similar-page?lang=en").status_code == 404
        )  # no likes
        assert client.get("/api/public/movies/999/similar-page?lang=en").status_code == 404
        # data in the world pool only: no page in either language
        assert client.get("/api/public/movies/6/similar-page?lang=en").status_code == 404
        assert client.get("/api/public/movies/6/similar-page?lang=ru").status_code == 404


def test_beyond_pages_limit_is_404(monkeypatch):
    with _client(monkeypatch, pages_limit="1") as client:
        assert client.get("/api/public/movies/1/similar-page").status_code == 200
        assert client.get("/api/public/movies/2/similar-page").status_code == 404
    with _client(monkeypatch, pages_limit="0") as client:
        assert client.get("/api/public/movies/1/similar-page").status_code == 404


def test_threshold_is_a_setting(monkeypatch):
    with _client(monkeypatch, min_items="4") as client:
        assert client.get("/api/public/movies/1/similar-page").status_code == 404
        assert client.get("/api/public/sitemap/similar").json() == []


def test_sitemap_lists_only_movies_with_pages(monkeypatch):
    with _client(monkeypatch, pages_limit="10") as client:
        body = client.get("/api/public/sitemap/similar").json()
    # 1..4 like each other (3 others each); 5 has no data, 6 only in one pool
    assert [i["id"] for i in body] == [1, 2, 3, 4]
    assert body[0]["title"] == "Movie 1"


def test_movie_page_says_whether_the_similar_page_exists(monkeypatch):
    with _client(monkeypatch) as client:
        assert client.get("/api/public/movies/1?lang=en").json()["similar_page"] is True
        assert client.get("/api/public/movies/5?lang=en").json()["similar_page"] is False
