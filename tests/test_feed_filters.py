"""Feed filters: applied to the recommender's candidates, options, impressions, metrics."""

import random

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from cinemate.api.app import create_app
from cinemate.config import RecommenderSettings
from cinemate.db.features import seed_genres
from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import Event, Movie, MovieGenre, Rating, SeenMark, User
from cinemate.db.session import create_all, make_engine
from cinemate.services.feed_filters import FeedFilters, feed_options
from cinemate.services.metrics import good_session_rate_by_filters
from cinemate.services.recommendations import get_recommendations

FANTASY, DRAMA, ANIMATION, HORROR = 14, 18, 16, 27
CF = dict(k=150, lam=1.0, min_overlap=1, pop_penalty=0.0, min_user_ratings=2, taste_weight=0)

DRAMAS = range(10, 40)  # every neighbour likes them: the top of the plain feed
ANIMATIONS = range(50, 62)  # a rare genre: only three neighbours like them
NEW_HORRORS = range(90, 93)  # 2020, liked by every neighbour
LONELY = range(70, 80)  # 2020, liked only by a user with nothing in common with the others


def _settings() -> RecommenderSettings:
    return RecommenderSettings(**CF)


def populate(session) -> None:
    """User 1 (the target) and users 2..8 like fantasy 1..6; user 9 likes only ``LONELY``."""
    session.add_all([Movie(id=i, title=f"m{i}", tmdb_type="movie") for i in range(1, 7)])
    session.add_all([MovieGenre(movie_id=i, genre_id=FANTASY) for i in range(1, 7)])
    session.add_all([User(id=i) for i in range(1, 10)])
    session.flush()
    for u in range(1, 9):
        for m in range(1, 7):
            session.add(Rating(user_id=u, movie_id=m, value=1))

    def add(m, genre, fans, **fields):
        session.add(Movie(id=m, title=f"m{m}", **{"tmdb_type": "movie", **fields}))
        session.add(MovieGenre(movie_id=m, genre_id=genre))
        for u in fans:
            session.add(Rating(user_id=u, movie_id=m, value=1))

    for m in DRAMAS:
        add(
            m,
            DRAMA,
            range(2, 9),
            tmdb_type="tv" if m % 3 == 0 else "movie",
            runtime=None if m == 12 else 80 + (m - 10) * 5,
            year=None if m == 13 else 1990 + (m - 10),
        )
    for m in ANIMATIONS:
        add(m, ANIMATION, range(2, 5), runtime=90, year=2010)
    for m in NEW_HORRORS:
        add(m, HORROR, range(2, 9), runtime=100, year=2020)
    for m in LONELY:
        add(m, HORROR, [9], runtime=100, year=2020)
    session.commit()


@pytest.fixture
def factory():
    engine = make_engine("sqlite:///:memory:")
    create_all(engine)
    seed_genres(engine)
    factory = sessionmaker(engine)
    with factory() as session:
        populate(session)
    return factory


def recommend(factory, filters=None, limit=20, user_id=1):
    with factory() as s:
        result = get_recommendations(
            s,
            MatrixStore(factory),
            s.get(User, user_id),
            limit=limit,
            settings=_settings(),
            rng=random.Random(0),
            filters=filters,
        )
        return result, {i.movie.id: i.movie for i in result.items}


def test_no_filters_is_the_plain_feed(factory):
    plain, _ = recommend(factory)
    empty, _ = recommend(factory, FeedFilters())
    assert [(i.movie.id, i.score, i.liked_by) for i in plain.items] == [
        (i.movie.id, i.score, i.liked_by) for i in empty.items
    ]
    assert plain.strategy == empty.strategy == "collaborative"


def test_each_filter_alone(factory):
    result, movies = recommend(factory, FeedFilters(type="tv"), limit=50)
    assert movies and all(m.tmdb_type == "tv" for m in movies.values())

    result, movies = recommend(factory, FeedFilters(type="movie"), limit=50)
    assert movies and all(m.tmdb_type != "tv" for m in movies.values())
    assert not set(movies) & {m for m in DRAMAS if m % 3 == 0}

    result, movies = recommend(factory, FeedFilters(genre=ANIMATION), limit=50)
    assert set(movies) == set(ANIMATIONS)

    result, movies = recommend(factory, FeedFilters(max_runtime=100), limit=50)
    assert movies and all(m.runtime is not None and m.runtime <= 100 for m in movies.values())

    result, movies = recommend(factory, FeedFilters(year_from=2010), limit=50)
    assert movies and all(m.year is not None and m.year >= 2010 for m in movies.values())


def test_all_filters_together(factory):
    filters = FeedFilters(type="movie", genre=DRAMA, max_runtime=130, year_from=1995)
    result, movies = recommend(factory, filters, limit=50)
    assert movies
    for m in movies.values():
        assert m.tmdb_type != "tv" and m.runtime <= 130 and m.year >= 1995
        assert m.id in DRAMAS
    expected = {
        m
        for m in DRAMAS
        if m % 3 and m != 12 and m != 13 and 80 + (m - 10) * 5 <= 130 and 1990 + (m - 10) >= 1995
    }
    assert set(movies) == expected


def test_rated_and_hidden_movies_stay_out_of_the_filtered_feed(factory):
    with factory() as s:
        s.add_all(
            [
                SeenMark(user_id=1, movie_id=50, type="watched"),
                SeenMark(user_id=1, movie_id=51, type="not_interested"),
                SeenMark(user_id=1, movie_id=52, type="want"),
                Rating(user_id=1, movie_id=53, value=-1),
            ]
        )
        s.commit()
    _, movies = recommend(factory, FeedFilters(genre=ANIMATION), limit=50)
    assert set(movies) == set(ANIMATIONS) - {50, 51, 52, 53}
    _, movies = recommend(factory, FeedFilters(type="movie"), limit=500)
    assert not set(movies) & (set(range(1, 7)) | {50, 51, 52, 53})


def test_rare_genre_fills_the_list_where_filtering_the_finished_feed_would_not(factory):
    plain, plain_movies = recommend(factory, limit=20)
    assert not set(plain_movies) & set(ANIMATIONS)  # all 20 places go to the dramas
    after = [i for i in plain.items if i.movie.id in ANIMATIONS]
    filtered, _ = recommend(factory, FeedFilters(genre=ANIMATION), limit=20)
    assert len(after) == 0
    assert len(filtered.items) == len(ANIMATIONS)


def test_order_inside_the_filter_is_the_plain_order(factory):
    plain, _ = recommend(factory, limit=100)
    filtered, _ = recommend(factory, FeedFilters(year_from=2000), limit=100)
    kept = [i.movie.id for i in plain.items if i.movie.id in {m.movie.id for m in filtered.items}]
    cf_part = [i.movie.id for i in filtered.items if i.liked_by]
    assert cf_part == [m for m in kept if m in set(cf_part)]


def test_unknown_runtime_or_year_never_passes(factory):
    _, movies = recommend(factory, FeedFilters(max_runtime=1000), limit=100)
    assert 12 not in movies and 13 in movies
    _, movies = recommend(factory, FeedFilters(year_from=1900), limit=100)
    assert 13 not in movies and 12 in movies


def test_a_short_filtered_list_is_topped_up_with_popular_movies_of_the_same_filter(factory):
    result, movies = recommend(factory, FeedFilters(year_from=2020), limit=50)
    ids = [i.movie.id for i in result.items]
    assert result.strategy == "collaborative"
    assert set(ids[:3]) == set(NEW_HORRORS)  # personal items first
    assert set(ids[3:]) == set(LONELY)  # then the popular ones, same filter
    assert all(m.year == 2020 for m in movies.values())
    assert len(ids) == len(set(ids))


def test_nothing_in_the_filter_gives_an_empty_feed(factory):
    result, _ = recommend(factory, FeedFilters(year_from=2100))
    assert result.items == []


def test_options_offer_only_what_has_ten_movies(factory):
    with factory() as s:
        options = feed_options(s, MatrixStore(factory), s.get(User, 1))
    genres = {g.id for g in options.genres}
    assert DRAMA in genres and ANIMATION in genres and HORROR in genres
    assert FANTASY not in genres  # the user has rated all six of them
    assert options.types == ["movie", "tv"]  # exactly ten series: 12, 15, ..., 39

    with factory() as s:
        s.add(SeenMark(user_id=1, movie_id=12, type="watched"))
        s.commit()
    with factory() as s:
        options = feed_options(s, MatrixStore(factory), s.get(User, 1))
    assert options.types == ["movie"]


# --- API -----------------------------------------------------------------------------------


@pytest.fixture
def app(factory):
    app = create_app("sqlite:///:memory:", recommender_settings=_settings())
    with app.state.session_factory() as session:
        seed_genres(session.get_bind())
        populate(session)
    return app


@pytest.fixture
def client(app):
    with TestClient(app) as client:
        me = client.post("/api/session").json()
        with app.state.session_factory() as session:
            # make the new anonymous user behave like user 1: same ratings, so they have neighbours
            user = session.scalars(select(User).order_by(User.id.desc())).first()
            for m in range(1, 7):
                session.add(Rating(user_id=user.id, movie_id=m, value=1))
            session.commit()
        client.me = me
        yield client


def ids(body):
    return [i["movie"]["id"] for i in body["items"]]


def test_api_filters_and_options(client):
    plain = client.get("/api/recommendations?limit=50").json()
    assert plain["options"]["types"] == ["movie", "tv"]
    assert {g["id"] for g in plain["options"]["genres"]} >= {DRAMA, ANIMATION}
    assert {"id", "name", "name_ru"} == set(plain["options"]["genres"][0])

    body = client.get(f"/api/recommendations?limit=50&genre={ANIMATION}&max_runtime=95").json()
    assert set(ids(body)) == set(ANIMATIONS)
    body = client.get("/api/recommendations?limit=50&type=tv").json()
    assert body["items"] and all(i["type"] == "tv" for i in body["items"])
    body = client.get("/api/recommendations?limit=50&year_from=2020").json()
    assert body["items"] and all(i["movie"]["year"] == 2020 for i in body["items"])


@pytest.mark.parametrize(
    "query", ["type=series", "genre=0", "max_runtime=0", "max_runtime=x", "year_from=1"]
)
def test_api_rejects_bad_filters(client, query):
    assert client.get(f"/api/recommendations?{query}").status_code == 422


def test_second_page_continues_the_first_without_repeats(client):
    query = "type=movie&year_from=1995"
    first = client.get(f"/api/recommendations?limit=10&{query}").json()
    sid = first["session_id"]
    assert len(first["items"]) == 10 and first["has_more"] is True
    second = client.get(
        f"/api/recommendations?limit=10&{query}&session_id={sid}&offset={first['next_offset']}"
    ).json()
    assert second["session_id"] == sid and second["items"]
    assert not set(ids(first)) & set(ids(second))
    assert second["options"] == first["options"]


def test_changed_filters_need_a_new_session(client):
    sid = client.get("/api/recommendations?limit=5&type=tv").json()["session_id"]
    again = client.get(f"/api/recommendations?limit=5&type=movie&session_id={sid}&offset=5")
    assert again.status_code == 409
    again = client.get(f"/api/recommendations?limit=5&session_id={sid}&offset=5")
    assert again.status_code == 409


def test_impressions_record_the_filters_and_metrics_split_by_them(app, client):
    plain = client.get("/api/recommendations?limit=5").json()
    filtered = client.get(f"/api/recommendations?limit=5&genre={ANIMATION}&max_runtime=95").json()
    with app.state.session_factory() as session:
        events = list(session.scalars(select(Event)))
        by_session = {sid: {e.filters for e in events if e.session_id == sid} for sid in
                      (plain["session_id"], filtered["session_id"])}  # fmt: skip
        assert by_session[plain["session_id"]] == {None}
        assert by_session[filtered["session_id"]] == {f"genre={ANIMATION};max_runtime=95"}
        user_id = events[0].user_id
        session.add(
            Event(user_id=user_id, session_id=filtered["session_id"], type="like", movie_id=50)
        )
        session.flush()
        rates = good_session_rate_by_filters(session)
    assert (rates["with filters"].total, rates["with filters"].good) == (1, 1)
    assert (rates["without filters"].total, rates["without filters"].good) == (1, 0)
