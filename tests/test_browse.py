import pytest
from fastapi.testclient import TestClient

from cinemate.api.app import create_app
from cinemate.db.models import ExternalRating, Movie, MovieGenre, Rating, User
from cinemate.services.browse import (
    MIN_INDEXABLE_MOVIES,
    CatalogFilter,
    facets,
    query_catalog,
)
from cinemate.services.public_movies import PublicLimit

COMEDY, DRAMA = 35, 18


def _movie(id, pop, **kw):
    base = {
        "id": id,
        "tmdb_type": "movie",
        "tmdb_id": 1000 + id,
        "title": f"Movie {id}",
        "poster_path": "/p.jpg",
        "overview": "text",
        "tmdb_popularity": pop,
        "year": 2020,
        "countries": ["US"],
    }
    return Movie(**{**base, **kw})


def _seed(app):
    """1..25 comedies 2020 US (25 -> pairs are indexable), 26 a Korean 2019 drama, 27 a closed
    movie (no poster) and 28 a 2020 tv comedy."""
    with app.state.session_factory() as s:
        s.add_all(_movie(i, 100.0 - i) for i in range(1, 26))
        s.add_all(
            [
                _movie(26, 10.0, year=2019, countries=["KR"], title="Parasite-like"),
                _movie(27, 99.0, poster_path=None),
                _movie(28, 5.0, tmdb_type="tv", year=2020),
            ]
        )
        s.flush()
        s.add_all(MovieGenre(movie_id=i, genre_id=COMEDY) for i in [*range(1, 26), 27, 28])
        s.add(MovieGenre(movie_id=26, genre_id=DRAMA))
        s.commit()


@pytest.fixture
def app(monkeypatch):
    monkeypatch.delenv("PUBLIC_MOVIES_LIMIT", raising=False)
    app = create_app("sqlite:///:memory:", warm_matrices=False)
    _seed(app)
    return app


def _ids(page):
    return [r.movie.id for r in page.rows]


def test_only_public_set_and_filters(app):
    with app.state.session_factory() as s:
        everything = query_catalog(s, CatalogFilter(), pool="world", sort="popular", page_size=60)
        assert 27 not in _ids(everything) and everything.total == 27
        comedy = query_catalog(s, CatalogFilter(genre_id=COMEDY), pool="world", sort="popular")
        assert comedy.total == 26  # 25 + the tv one, not the closed movie
        assert query_catalog(s, CatalogFilter(year=2019), pool="world").total == 1
        assert query_catalog(s, CatalogFilter(decade=2020), pool="world").total == 26
        assert query_catalog(s, CatalogFilter(decade=2010), pool="world").total == 1
        assert query_catalog(s, CatalogFilter(country="KR"), pool="world").total == 1
        assert query_catalog(s, CatalogFilter(type="tv"), pool="world").total == 1
        both = CatalogFilter(genre_id=DRAMA, country="KR", year=2019)
        assert _ids(query_catalog(s, both, pool="world")) == [26]


def test_limit_bounds_the_selection(app):
    with app.state.session_factory() as s:
        page = query_catalog(
            s, CatalogFilter(), pool="world", sort="popular", limit=PublicLimit(3, 0)
        )
        assert _ids(page) == [1, 2, 3] and page.total == 3
        assert query_catalog(s, CatalogFilter(), pool="world", limit=0).total == 0


def test_bad_country_and_sort(app):
    with app.state.session_factory() as s:
        with pytest.raises(ValueError):
            query_catalog(s, CatalogFilter(country='K%"'), pool="world")
        with pytest.raises(ValueError):
            query_catalog(s, CatalogFilter(), pool="world", sort="random")


def test_paging_is_stable(app):
    with app.state.session_factory() as s:
        f = CatalogFilter(genre_id=COMEDY)
        first = query_catalog(s, f, pool="world", sort="popular", page_size=10, page=1)
        second = query_catalog(s, f, pool="world", sort="popular", page_size=10, page=2)
        third = query_catalog(s, f, pool="world", sort="popular", page_size=10, page=3)
    ids = _ids(first) + _ids(second) + _ids(third)
    assert ids == [*range(1, 26), 28]
    assert len(set(ids)) == len(ids)


def _rate(app, movie_id, likes, dislikes, pool):
    with app.state.session_factory() as s:
        users = [User(is_synthetic=True, pool=pool) for _ in range(likes + dislikes)]
        s.add_all(users)
        s.flush()
        s.add_all(
            Rating(user_id=u.id, movie_id=movie_id, value=1 if i < likes else -1)
            for i, u in enumerate(users)
        )
        s.commit()


def test_liked_sort_uses_pool_and_minimum(app):
    _rate(app, 5, 10, 0, "ru")  # 100% in ru
    _rate(app, 6, 9, 3, "ru")  # 75%
    _rate(app, 7, 5, 0, "ru")  # too few ratings: ignored
    _rate(app, 8, 20, 0, "world")  # other pool
    with app.state.session_factory() as s:
        ru = query_catalog(s, CatalogFilter(genre_id=COMEDY), pool="ru", page_size=4)
        assert _ids(ru)[:2] == [5, 6]
        assert [r.like_percent for r in ru.rows[:2]] == [100.0, 75.0]
        assert ru.rows[0].ratings_count == 10
        assert _ids(ru)[2:] == [1, 2]  # the rest by popularity
        assert all(r.like_percent is None for r in ru.rows[2:])
        world = query_catalog(s, CatalogFilter(genre_id=COMEDY), pool="world", page_size=2)
        assert _ids(world)[0] == 8


def test_new_and_imdb_sorts(app):
    with app.state.session_factory() as s:
        s.add_all(
            [
                ExternalRating(movie_id=3, source="imdb", value=9.0, votes=5000),
                ExternalRating(movie_id=4, source="imdb", value=9.9, votes=10),  # too few votes
                ExternalRating(movie_id=2, source="imdb", value=7.0, votes=5000),
            ]
        )
        s.commit()
        imdb = query_catalog(s, CatalogFilter(), pool="world", sort="imdb", page_size=3)
        assert _ids(imdb) == [3, 2, 1]
        new = query_catalog(s, CatalogFilter(), pool="world", sort="new", page_size=60)
        assert _ids(new)[-1] == 26  # 2019 after every 2020 movie


def test_facets_count_pairs_over_threshold(app):
    with app.state.session_factory() as s:
        data = facets(s)
    assert {(g.id, n) for g, n in data.genres} == {(COMEDY, 26), (DRAMA, 1)}
    assert dict(data.years) == {2020: 26, 2019: 1}
    assert dict(data.countries) == {"US": 26, "KR": 1}
    assert MIN_INDEXABLE_MOVIES == 20
    assert data.genre_year == [(COMEDY, 2020, 26)]
    assert data.genre_country == [(COMEDY, "US", 26)]


def test_api_page_and_highlights(app):
    _rate(app, 5, 10, 0, "ru")
    client = TestClient(app)
    body = client.get(f"/api/public/catalog?genre={COMEDY}&year=2020&lang=ru").json()
    assert "cinemate_session" not in client.cookies
    assert body["total"] == 26 and body["pages"] == 2 and body["page"] == 1
    assert body["items"][0]["id"] == 5 and body["items"][0]["cinemate"]["like_percent"] == 100.0
    assert body["highlights_by"] == "cinemate" and [h["id"] for h in body["highlights"]] == [5]
    en = client.get(f"/api/public/catalog?genre={COMEDY}&lang=en").json()
    assert en["highlights_by"] == "popularity"
    assert [h["id"] for h in en["highlights"]] == [1, 2, 3]
    page2 = client.get(f"/api/public/catalog?genre={COMEDY}&page=2&sort=popular").json()
    assert [i["id"] for i in page2["items"]] == [25, 28]


def test_api_errors_and_empty(app):
    client = TestClient(app)
    assert client.get("/api/public/catalog?page=9").status_code == 404
    assert client.get("/api/public/catalog?country=zzz").status_code == 422
    assert client.get("/api/public/catalog?sort=random").status_code == 422
    empty = client.get("/api/public/catalog?year=1900").json()
    assert empty["total"] == 0 and empty["items"] == [] and empty["pages"] == 1


def test_api_kinopoisk_only_for_ru(app, monkeypatch):
    monkeypatch.setenv("SHOW_KINOPOISK_RATING", "all")
    with app.state.session_factory() as s:
        s.add(ExternalRating(movie_id=1, source="kinopoisk", value=8.0, votes=100))
        s.commit()
    client = TestClient(app)

    def sources(lang):
        body = client.get(f"/api/public/catalog?genre={COMEDY}&sort=popular&lang={lang}").json()
        return [r["source"] for r in body["items"][0]["ratings"]]

    assert sources("ru") == ["kinopoisk"] and sources("en") == []


def test_api_facets(app):
    body = TestClient(app).get("/api/public/catalog/facets").json()
    assert body["min_indexable"] == 20
    assert {"id": COMEDY, "name_en": "Comedy", "name_ru": "комедия", "count": 26} in body["genres"]
    assert body["genre_year"] == [[COMEDY, 2020, 26]]
    assert body["countries"][0] == ["US", 26]


def test_wilson_puts_many_ratings_above_a_perfect_handful(app):
    _rate(app, 5, 10, 0, "ru")  # 100% of 10
    _rate(app, 6, 970, 30, "ru")  # 97% of 1000
    with app.state.session_factory() as s:
        page = query_catalog(s, CatalogFilter(genre_id=COMEDY), pool="ru", page_size=3)
    assert _ids(page)[:2] == [6, 5]
    assert page.sort == "liked" and "liked" in page.sorts


def test_liked_ties_keep_popularity_order(app):
    _rate(app, 6, 8, 2, "ru")
    _rate(app, 5, 8, 2, "ru")
    with app.state.session_factory() as s:
        page = query_catalog(s, CatalogFilter(genre_id=COMEDY), pool="ru", page_size=2)
        popular = query_catalog(s, CatalogFilter(genre_id=COMEDY), pool="ru", sort="popular")
    want = [i for i in _ids(popular) if i in (5, 6)]
    assert _ids(page) == want


def test_weighted_imdb_prefers_many_votes_and_puts_unrated_last(app):
    with app.state.session_factory() as s:
        s.add_all(
            [
                ExternalRating(movie_id=3, source="imdb", value=9.5, votes=1_000_000),
                ExternalRating(movie_id=2, source="imdb", value=9.6, votes=3_000),
                *(
                    ExternalRating(movie_id=i, source="imdb", value=6.0, votes=50_000)
                    for i in range(4, 12)
                ),
            ]
        )
        s.commit()
        page = query_catalog(s, CatalogFilter(), pool="world", sort="imdb", page_size=60)
    assert _ids(page)[:2] == [3, 2]
    assert _ids(page)[-1] not in range(2, 12)  # unrated movies close the list


def test_weighted_imdb_formula():
    from cinemate.services.browse import weighted_imdb

    assert weighted_imdb(9.0, 25_000, 7.0) == 8.0
    assert weighted_imdb(9.5, 1_000_000, 7.0) > weighted_imdb(9.6, 3_000, 7.0)


def test_api_without_ratings_offers_no_liked_sort(app):
    client = TestClient(app)
    for query in ("", "&sort=liked"):
        body = client.get(f"/api/public/catalog?genre={COMEDY}&lang=ru{query}").json()
        assert body["sort"] == "popular" and "liked" not in body["sorts"]
    popular = client.get(f"/api/public/catalog?genre={COMEDY}&sort=popular").json()
    liked = client.get(f"/api/public/catalog?genre={COMEDY}&sort=liked").json()
    assert [i["id"] for i in liked["items"]] == [i["id"] for i in popular["items"]]


def test_api_with_ratings_offers_and_applies_liked_sort(app):
    _rate(app, 5, 10, 0, "ru")
    body = TestClient(app).get(f"/api/public/catalog?genre={COMEDY}&lang=ru").json()
    assert body["sort"] == "liked" and body["sorts"][0] == "liked"
