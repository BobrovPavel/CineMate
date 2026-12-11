import pytest
from scipy.sparse import csr_matrix
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from cinemate.db.matrix_store import MatrixStore
from cinemate.db.models import Movie, Rating, SeenMark, User
from cinemate.db.session import create_all, make_engine
from cinemate.services.onboarding import onboarding_for_user, pick_onboarding_movies


def _matrix(columns):
    """columns: list of lists of +1/-1 (one list of votes per movie)."""
    rows, cols, data = [], [], []
    for c, votes in enumerate(columns):
        for r, v in enumerate(votes):
            rows.append(r)
            cols.append(c)
            data.append(v)
    n_users = max(len(v) for v in columns)
    return csr_matrix((data, (rows, cols)), shape=(n_users, len(columns)))


def test_controversial_before_unanimous():
    m = _matrix([[1, 1, 1, 1], [1, -1, 1, -1], [1, 1, 1, -1]])
    assert pick_onboarding_movies(m, [[], [], []]) == [1, 2, 0]


def test_genre_limit_with_fill():
    m = _matrix([[1, -1]] * 5 + [[1, 1]])
    genres = [["Drama"]] * 5 + [["Comedy"]]
    # Drama capped at 3 while Comedy is available
    assert pick_onboarding_movies(m, genres, n=4) == [0, 1, 2, 5]
    # not enough alternatives -> skipped ones fill the rest
    assert pick_onboarding_movies(m, genres, n=6) == [0, 1, 2, 5, 3, 4]
    assert sorted(pick_onboarding_movies(m, genres, n=6)) == [0, 1, 2, 3, 4, 5]


def test_exclude_and_n_larger_than_pool():
    m = _matrix([[1, -1], [1, -1], [1, 1]])
    assert pick_onboarding_movies(m, [[]] * 3, n=50, pool=2, exclude={0}) == [1, 2]


def test_pool_keeps_most_rated():
    m = _matrix([[1, -1], [1, -1, 1], [1]])
    # column 1 has the most ratings, so it is the only one kept
    assert pick_onboarding_movies(m, [[]] * 3, pool=1) == [1]


def test_deterministic_ties_and_empty():
    m = _matrix([[1, -1]] * 4)
    assert pick_onboarding_movies(m, [[]] * 4, n=3) == [0, 1, 2]
    assert pick_onboarding_movies(csr_matrix((0, 0)), [], n=3) == []


@pytest.fixture
def factory():
    engine = make_engine("sqlite:///:memory:")
    create_all(engine)
    return sessionmaker(engine)


def test_onboarding_for_user_excludes_done(factory):
    with factory() as s:
        s.add_all([User(id=1), User(id=2), User(id=3)])
        s.add_all(Movie(id=i, title=f"m{i}", genres=[f"g{i}"]) for i in (1, 2, 3, 4))
        s.flush()
        for mid in (1, 2, 3, 4):
            s.add(Rating(user_id=1, movie_id=mid, value=1))
            s.add(Rating(user_id=2, movie_id=mid, value=-1 if mid != 4 else 1))
        s.add(SeenMark(user_id=3, movie_id=2, type="watched"))
        s.add(Rating(user_id=3, movie_id=1, value=1))
        s.commit()
    store = MatrixStore(factory)
    with factory() as s:
        user = s.get(User, 3)
        movies = onboarding_for_user(s, store, user, n=10)
        assert [m.id for m in movies] == [3, 4]


def test_onboarding_does_not_load_movies_outside_pool(factory):
    with factory() as s:
        s.add_all([User(id=1), User(id=2), User(id=99)])
        s.add_all(Movie(id=i, title=f"m{i}", genres=["g"]) for i in range(1, 101))
        s.flush()
        for mid in (1, 2, 3):
            s.add(Rating(user_id=1, movie_id=mid, value=1))
            s.add(Rating(user_id=2, movie_id=mid, value=-1))
        s.commit()
    store = MatrixStore(factory)
    with factory() as s:
        user = s.get(User, 99)
        movies = onboarding_for_user(s, store, user, n=2)
        loaded = {m.id for m in s.identity_map.values() if isinstance(m, Movie)}
    assert len(movies) == 2
    assert loaded == {m.id for m in movies}


def _seed_varied(s, n_movies=40, n_users=12):
    s.add_all(User(id=u) for u in range(1, n_users + 2))
    s.add_all(Movie(id=m, title=f"m{m}", genres=[f"g{m % 4}"]) for m in range(1, n_movies + 1))
    s.flush()
    from cinemate.db.models import Genre, MovieGenre

    s.add_all(Genre(id=g, name_en=f"g{g}", name_ru=f"g{g}") for g in range(1, 5))
    s.flush()
    s.add_all(MovieGenre(movie_id=m, genre_id=m % 4 + 1) for m in range(1, n_movies + 1))
    for u in range(1, n_users + 1):
        for m in range(1, n_movies + 1):
            if (u * m) % 3 == 0 or m <= u:
                s.add(Rating(user_id=u, movie_id=m, value=1 if (u + m * m) % 5 < 3 else -1))
    s.commit()


def _legacy(session, store, user, n):
    from cinemate.db.features import genre_ids_by_movie

    r = store.get(user.pool)
    done = set(session.scalars(select(Rating.movie_id).where(Rating.user_id == user.id)))
    done |= set(session.scalars(select(SeenMark.movie_id).where(SeenMark.user_id == user.id)))
    g = genre_ids_by_movie(session, r.movie_ids)
    genres = [g.get(m, []) for m in r.movie_ids]
    exclude = {i for i, m in enumerate(r.movie_ids) if m in done}
    return [r.movie_ids[i] for i in pick_onboarding_movies(r.matrix, genres, n=n, exclude=exclude)]


def test_cached_path_matches_pick_onboarding_movies(factory):
    with factory() as s:
        _seed_varied(s)
        s.add(SeenMark(user_id=13, movie_id=3, type="watched"))
        s.commit()
    store = MatrixStore(factory)
    with factory() as s:
        for uid in (1, 5, 11, 13):
            user = s.get(User, uid)
            got = [m.id for m in onboarding_for_user(s, store, user, n=15)]
            assert got == _legacy(s, store, user, 15)
            assert got


def test_candidates_recomputed_after_rebuild(factory):
    with factory() as s:
        _seed_varied(s)
    store = MatrixStore(factory)
    with factory() as s:
        user = s.get(User, 13)
        before = [m.id for m in onboarding_for_user(s, store, user, n=10)]
        s.query(Rating).filter(Rating.movie_id == before[0]).delete()
        s.commit()
        store.rebuild_now()
        after = [m.id for m in onboarding_for_user(s, store, user, n=10)]
        assert after == _legacy(s, store, user, 10)
        assert before[0] not in after


def test_repeat_request_makes_no_genre_or_bulk_queries(factory):
    from sqlalchemy import event

    with factory() as s:
        _seed_varied(s)
    store = MatrixStore(factory)
    statements: list[tuple[str, object]] = []
    engine = factory.kw["bind"]

    def record(conn, cursor, statement, parameters, context, executemany):
        statements.append((statement, parameters))

    with factory() as s:
        user = s.get(User, 13)
        onboarding_for_user(s, store, user, n=10)
        event.listen(engine, "before_cursor_execute", record)
        try:
            onboarding_for_user(s, store, user, n=10)
        finally:
            event.remove(engine, "before_cursor_execute", record)
    assert statements
    assert not any("movie_genres" in st for st, _ in statements)
    assert all(len(p) < 100 for _, p in statements)
