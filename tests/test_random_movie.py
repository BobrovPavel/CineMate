"""``GET /api/random``: a random good movie for "Not sure what to watch?" (#477)."""

import random

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select

from cinemate.api.app import create_app
from cinemate.db.models import ExternalRating, Movie, MovieGenre, Rating, SeenMark, User
from cinemate.services.public_movies import public_limit
from cinemate.services.random_movie import RandomFilter, pick_random

COMEDY, DRAMA = 35, 18


def _movie(id, *, imdb=8.0, votes=20000, **kw):
    base = {
        "id": id,
        "tmdb_type": "movie",
        "tmdb_id": 1000 + id,
        "title": f"Title {id}",
        "title_ru": f"Название {id}",
        "poster_path": "/p.jpg",
        "overview": f"About {id}",
        "overview_ru": f"О фильме {id}",
        "tmdb_popularity": 500.0 - id,
        "year": 2015,
        "runtime": 100,
    }
    return Movie(**{**base, **kw}), ExternalRating(
        movie_id=id, source="imdb", value=imdb, votes=votes
    )


@pytest.fixture
def app(monkeypatch):
    monkeypatch.delenv("PUBLIC_MOVIES_LIMIT", raising=False)
    app = create_app("sqlite:///:memory:", warm_matrices=False)
    rows = [
        _movie(1, runtime=90, year=2020),  # short, recent drama film
        _movie(2, runtime=150, year=2001),  # long, old film
        _movie(3, tmdb_type="tv", runtime=45, year=2018),  # series
        _movie(4, imdb=6.9),  # rating too low
        _movie(5, votes=4999),  # too few votes
        _movie(6, overview=None, overview_ru="только по-русски"),  # no English description
        _movie(7, overview_ru="  "),  # no Russian description
        _movie(8, runtime=None, year=None),  # unknown runtime and year
    ]
    with app.state.session_factory() as s:
        for movie, imdb in rows:
            s.add_all([movie, imdb])
        s.flush()
        s.add_all(
            [
                MovieGenre(movie_id=1, genre_id=DRAMA),
                MovieGenre(movie_id=2, genre_id=COMEDY),
                MovieGenre(movie_id=3, genre_id=DRAMA),
            ]
        )
        s.commit()
    return app


@pytest.fixture
def anon(app):
    with TestClient(app) as client:
        yield client


@pytest.fixture
def client(app):
    with TestClient(app) as client:
        client.post("/api/session")
        yield client


def _ids(client, n=60, headers=None, **params):
    """Ids the endpoint gives over ``n`` requests (a random pick, so many of them)."""
    found = set()
    for _ in range(n):
        data = client.get("/api/random", params=params, headers=headers).json()
        if data["movie"] is not None:
            found.add(data["movie"]["id"])
    return found


EN = {"X-Page-Lang": "en"}
RU = {"X-Page-Lang": "ru"}


def test_only_good_movies_with_a_description_in_the_page_language(anon):
    assert _ids(anon, headers=EN) == {1, 2, 3, 7, 8}  # 4: rating, 5: votes, 6: no English text
    assert _ids(anon, headers=RU) == {1, 2, 3, 6, 8}  # 7: no Russian text


def test_card_has_what_the_block_shows(anon):
    data = anon.get("/api/random", params={"genre": COMEDY}, headers=RU).json()
    movie = data["movie"]
    assert data["total"] == 1
    assert movie["id"] == 2
    assert movie["type"] == "movie"
    assert movie["title"] == "Название 2"
    assert movie["original_title"] == "Title 2"
    assert movie["year"] == 2001 and movie["runtime"] == 150
    assert movie["overview"] == "О фильме 2"
    assert movie["poster_path"] == "/p.jpg"
    assert movie["genres"] == ["Комедия"]
    assert movie["ratings"][0]["source"] == "imdb" and movie["ratings"][0]["value"] == 8.0


def test_english_page_gets_english_text(anon):
    movie = anon.get("/api/random", params={"genre": COMEDY}, headers=EN).json()["movie"]
    assert movie["title"] == "Title 2" and movie["overview"] == "About 2"
    assert movie["genres"] == ["Comedy"]


@pytest.mark.parametrize(
    ("params", "expected"),
    [
        ({"type": "tv"}, {3}),
        ({"type": "movie"}, {1, 2, 7, 8}),
        ({"genre": DRAMA}, {1, 3}),
        ({"max_runtime": 120}, {1, 3, 7}),  # 8 has no runtime: never passes
        ({"year_from": 2010}, {1, 3, 7}),  # 8 has no year: never passes
        ({"type": "movie", "genre": DRAMA, "max_runtime": 120, "year_from": 2010}, {1}),
    ],
)
def test_each_filter(anon, params, expected):
    assert _ids(anon, headers=EN, **params) == expected


def test_nothing_fits_gives_an_empty_answer(anon):
    response = anon.get("/api/random", params={"type": "tv", "genre": COMEDY}, headers=EN)
    assert response.status_code == 200
    assert response.json() == {"movie": None, "total": 0}


def test_shown_movies_do_not_repeat(anon):
    shown = [1, 2, 3, 7]
    assert _ids(anon, headers=EN, shown=shown) == {8}


def test_shown_movies_come_back_when_nothing_else_fits(anon):
    data = anon.get("/api/random", params={"type": "tv", "shown": [3]}, headers=EN).json()
    assert data["movie"]["id"] == 3 and data["total"] == 1


def test_too_many_shown_ids_are_refused(anon):
    assert anon.get("/api/random", params={"shown": list(range(1, 52))}).status_code == 422


def test_rated_watched_hidden_and_saved_are_left_out(client, app):
    with app.state.session_factory() as s:
        user = s.scalars(select(User).where(User.is_synthetic.is_(False))).one()
        s.add(Rating(user_id=user.id, movie_id=1, value=1))
        s.add_all(SeenMark(user_id=user.id, movie_id=m, type=t) for m, t in HIDDEN)
        s.commit()
    assert _ids(client, headers=EN) == {8}


HIDDEN = [(2, "watched"), (3, "not_interested"), (7, "want")]


def test_not_seen_mark_does_not_hide(client, app):
    with app.state.session_factory() as s:
        user = s.scalars(select(User).where(User.is_synthetic.is_(False))).one()
        s.add(SeenMark(user_id=user.id, movie_id=8, type="not_seen"))
        s.commit()
    assert 8 in _ids(client, headers=EN)


def test_visitor_without_profile_sees_everything(anon, app):
    with app.state.session_factory() as s:
        s.add(User(is_synthetic=True))
        s.flush()
        s.commit()
    assert _ids(anon, headers=EN) == {1, 2, 3, 7, 8}


def test_pick_is_in_memory_and_does_not_scan_movies(anon, app):
    anon.get("/api/random", headers=EN)  # builds the snapshot
    statements = []
    engine = app.state.session_factory.kw["bind"]

    @event.listens_for(engine, "before_cursor_execute")
    def _log(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    anon.get("/api/random", headers=EN)
    movies_reads = [s for s in statements if "FROM movies" in s and "WHERE movies.id = ?" not in s]
    assert statements  # the listener works: the card of the pick is read
    assert movies_reads == []


def test_pick_random_is_uniform_over_what_fits(app):
    snapshot = app.state.catalog_cache.get(public_limit())
    rng = random.Random(1)
    seen = {pick_random(snapshot, "en", RandomFilter(), rng=rng).movie_id for _ in range(100)}
    assert seen == {1, 2, 3, 7, 8}


def test_public_random_gives_a_card_the_pool_size_and_the_best_known(anon):
    data = anon.get("/api/public/random", params={"lang": "en"}).json()
    assert data["total"] == 5  # ids 1, 2, 3, 7, 8: the good ones with an English description
    assert data["movie"]["id"] in {1, 2, 3, 7, 8}
    assert data["movie"]["poster_path"] == "/p.jpg"
    # popularity order, at most 12
    assert [m["id"] for m in data["top"]] == [1, 2, 3, 7, 8]
    assert data["top"][0]["title"] == "Title 1" and data["top"][2]["type"] == "tv"


def test_public_random_uses_the_page_language(anon):
    data = anon.get("/api/public/random", params={"lang": "ru"}).json()
    assert data["total"] == 5  # 6 has a Russian description, 7 does not (ids 1, 2, 3, 6, 8)
    assert data["top"][0]["title"] == "Название 1" and data["top"][0]["title_en"] == "Title 1"
    assert data["movie"]["overview"].startswith(("О фильме", "только"))


def test_public_random_ignores_the_visitor(client):
    assert client.get("/api/public/random", params={"lang": "en"}).status_code == 200


def test_public_random_of_a_series_page_has_only_series(anon):
    data = anon.get("/api/public/random", params={"lang": "en", "type": "tv"}).json()
    assert data["total"] == 1
    assert data["movie"]["id"] == 3 and data["movie"]["type"] == "tv"
    assert [m["id"] for m in data["top"]] == [3]


def test_public_random_of_a_genre_page_has_only_that_genre(anon, monkeypatch):
    monkeypatch.setattr("cinemate.api.public_routes.RANDOM_MIN_GENRE", 1)
    params = {"lang": "en", "type": "movie", "genre": DRAMA}
    for _ in range(20):
        data = anon.get("/api/public/random", params=params).json()
        assert data["movie"]["id"] == 1  # 3 is a drama too, but a series
    assert data["total"] == 1
    assert [m["id"] for m in data["top"]] == [1]


def test_genre_with_too_few_films_has_no_page(anon):
    # The pool holds 1 drama and 1 comedy film, far below RANDOM_MIN_GENRE.
    for genre in (DRAMA, COMEDY, 99999):
        r = anon.get("/api/public/random", params={"lang": "en", "type": "movie", "genre": genre})
        assert r.status_code == 404


def test_random_pages_list_genres_above_the_bar_and_the_series(anon, monkeypatch):
    monkeypatch.setattr("cinemate.api.public_routes.RANDOM_MIN_GENRE", 1)
    data = anon.get("/api/public/random/pages").json()
    assert data["series"] == 1
    assert [(g["id"], g["name_en"], g["count"]) for g in data["genres"]] == [
        (DRAMA, "Drama", 1),
        (COMEDY, "Comedy", 1),
    ]
    monkeypatch.setattr("cinemate.api.public_routes.RANDOM_MIN_GENRE", 2)
    assert anon.get("/api/public/random/pages").json()["genres"] == []


def test_genre_bar_is_exact_and_the_same_in_both_languages(app, anon, monkeypatch):
    """30 horror films (one without a Russian text), plus other genres and a horror series; the
    page has 12 best-known of the genre only, and exists at exactly ``RANDOM_MIN_GENRE``."""
    horror = 27
    with app.state.session_factory() as s:
        for i in range(100, 130):
            movie, rating = _movie(i, overview_ru=None if i == 100 else f"О {i}")
            s.add_all([movie, rating])
            s.flush()
            s.add(MovieGenre(movie_id=i, genre_id=horror))
        for i in range(200, 205):  # other genres
            movie, rating = _movie(i)
            s.add_all([movie, rating])
            s.flush()
            s.add(MovieGenre(movie_id=i, genre_id=COMEDY))
        movie, rating = _movie(300, tmdb_type="tv")  # a horror series
        s.add_all([movie, rating])
        s.flush()
        s.add(MovieGenre(movie_id=300, genre_id=horror))
        s.commit()
    params = {"type": "movie", "genre": horror}
    monkeypatch.setattr("cinemate.api.public_routes.RANDOM_MIN_GENRE", 30)
    data = anon.get("/api/public/random", params={"lang": "en", **params}).json()
    assert data["total"] == 30
    assert [m["id"] for m in data["top"]] == list(range(100, 112))  # 12, popularity order
    # Russian: 29 films with a text, but the page exists because the bar is counted in English
    ru = anon.get("/api/public/random", params={"lang": "ru", **params})
    assert ru.status_code == 200 and ru.json()["total"] == 29
    assert [g["id"] for g in anon.get("/api/public/random/pages").json()["genres"]] == [horror]
    monkeypatch.setattr("cinemate.api.public_routes.RANDOM_MIN_GENRE", 31)
    for lang in ("en", "ru"):
        assert anon.get("/api/public/random", params={"lang": lang, **params}).status_code == 404
    assert anon.get("/api/public/random/pages").json()["genres"] == []
