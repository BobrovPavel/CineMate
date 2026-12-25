"""English and Russian overviews: storage, enrichment, pages, public set (issue #443)."""

import importlib.util
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.api.app import create_app
from cinemate.db.enrich import enrich_movies, public_coverage
from cinemate.db.models import Movie
from cinemate.db.session import create_all, make_engine
from cinemate.services.localized import pick_text
from cinemate.services.public_movies import public_ids
from cinemate.tmdb import TmdbClient, TmdbDetails


def _details(**kw):
    return TmdbDetails(
        tmdb_type="movie", tmdb_id=kw.pop("tmdb_id", 1), title="T", original_title=None, year=None,
        poster_path=None, runtime=None, **kw,
    )  # fmt: skip


class FakeClient(TmdbClient):
    def __init__(self, known):
        self.known = known
        self.requested = []

    def fetch_details(self, tmdb_type, tmdb_id, extended=False, **_):
        self.requested.append((tmdb_type, tmdb_id))
        return self.known.get((tmdb_type, tmdb_id))


def _session(*movies):
    engine = make_engine("sqlite:///:memory:")
    create_all(engine)
    session = Session(engine)
    session.add_all(movies)
    session.commit()
    return session


def test_pick_text_by_language():
    assert pick_text("en", "ru", "en") == ("en", "en")
    assert pick_text(None, "ru", "en") == (None, None)
    assert pick_text("en", "ru", "ru") == ("ru", "ru")
    assert pick_text("en", None, "ru") == ("en", "en")
    assert pick_text(" ", " ", "ru") == (None, None)


def test_refresh_keeps_both_texts_and_empty_answer_erases_nothing():
    session = _session(Movie(title="A", tmdb_type="movie", tmdb_id=1))
    full = _details(
        overview="eng", overview_ru="рус", tagline="tag", tagline_ru="слоган", imdb_id=None
    )
    enrich_movies(session, FakeClient({("movie", 1): full}))
    movie = session.scalar(select(Movie))
    assert (movie.overview, movie.overview_ru) == ("eng", "рус")
    assert (movie.tagline, movie.tagline_ru) == ("tag", "слоган")
    movie.tmdb_fetched_at = None
    session.commit()
    enrich_movies(session, FakeClient({("movie", 1): _details()}))
    movie = session.scalar(select(Movie))
    assert (movie.overview, movie.overview_ru) == ("eng", "рус")
    assert (movie.tagline, movie.tagline_ru) == ("tag", "слоган")


def _public(id, **kw):
    base = {
        "id": id, "tmdb_type": "movie", "tmdb_id": 100 + id, "title": f"M{id}",
        "poster_path": "/p.jpg", "tmdb_popularity": 10.0 - id,
    }  # fmt: skip
    return Movie(**{**base, **kw})


def test_movie_without_english_overview_is_asked_once():
    session = _session(_public(1, overview_ru="только русский"))
    client = FakeClient(
        {("movie", 100 + 1): _details(tmdb_id=101, overview_ru="только русский", extended=True)}
    )
    enrich_movies(session, client, extended=True, public_limit=10)
    first = list(client.requested)
    assert first  # asked at least for the first fill
    enrich_movies(session, client, extended=True, public_limit=10)
    assert client.requested == first  # nothing new is requested the next day


def test_english_overview_pass_takes_public_movies_without_it():
    session = _session(
        _public(1, overview_ru="рус", details_fetched_at=None),
        _public(2, overview="eng"),
    )
    client = FakeClient({("movie", 101): _details(tmdb_id=101, overview="now english")})
    enrich_movies(session, client, extended=True, public_limit=10)
    movie = session.get(Movie, 1)
    assert movie.overview == "now english"
    assert movie.overview_ru == "рус"
    cov = public_coverage(session, 10)
    assert (cov.total, cov.overview_en, cov.overview_ru) == (2, 2, 1)


def test_public_set_includes_movies_with_one_language_only():
    session = _session(
        _public(1, overview="eng"),
        _public(2, overview_ru="рус"),
        _public(3, overview=None, overview_ru="  "),
    )
    ids = set(session.scalars(public_ids(10)))
    assert ids == {1, 2}


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("PUBLIC_MOVIES_LIMIT", "10")
    app = create_app("sqlite:///:memory:", warm_matrices=False)
    with app.state.session_factory() as session:
        session.add_all(
            [
                _public(1, overview_ru="Только русский", tagline_ru="Слоган"),
                _public(2, overview="English text", overview_ru="Русский текст", tagline="Tag"),
                _public(3, overview="English only"),
            ]
        )
        session.commit()
    with TestClient(app) as c:
        yield c


def _get(client, id, lang):
    return client.get(f"/api/public/movies/{id}?lang={lang}").json()


def test_english_page_never_returns_russian_text(client):
    body = _get(client, 1, "en")
    assert body["public"] is True
    assert body["overview"] is None and body["tagline"] is None


def test_russian_page_uses_russian_then_english_marked(client):
    assert _get(client, 2, "ru")["overview"] == "Русский текст"
    assert _get(client, 2, "ru")["overview_lang"] == "ru"
    fallback = _get(client, 3, "ru")
    assert (fallback["overview"], fallback["overview_lang"]) == ("English only", "en")
    assert _get(client, 2, "ru")["tagline"] == "Tag"
    assert _get(client, 2, "ru")["tagline_lang"] == "en"
    assert _get(client, 1, "ru")["tagline"] == "Слоган"


def _migration():
    path = Path(__file__).parent.parent / "migrations/versions/0031_overview_ru.py"
    spec = importlib.util.spec_from_file_location("m0031", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_migration_moves_russian_and_keeps_english_with_a_russian_word():
    import sqlalchemy as sa

    module = _migration()
    english_with_word = "The film about a Russian word: Спутник, and a long English sentence."
    engine = sa.create_engine("sqlite://")
    with engine.begin() as conn:
        conn.execute(
            sa.text("CREATE TABLE movies (id INTEGER PRIMARY KEY, overview TEXT, overview_ru TEXT)")
        )
        rows = [
            (1, "Это русский текст о фильме."),
            (2, english_with_word),
            (3, "Plain English."),
            (4, None),
            (5, "Ещё один русский текст."),
        ]
        for id_, text in rows:
            conn.execute(
                sa.text("INSERT INTO movies (id, overview) VALUES (:i, :t)"), {"i": id_, "t": text}
            )
        moved = module.move_russian_overviews(conn, batch=2)
        got = {
            r.id: (r.overview, r.overview_ru) for r in conn.execute(sa.text("SELECT * FROM movies"))
        }
    assert moved == 2
    assert got[1] == (None, "Это русский текст о фильме.")
    assert got[2] == (english_with_word, None)
    assert got[3] == ("Plain English.", None)
    assert got[5][0] is None


def test_public_set_size_is_the_same_after_the_move():
    """Russian-only movies stay in the set once their text moved to ``overview_ru``."""
    session = _session(
        _public(1, overview="eng"),
        _public(2, overview="Русский текст о фильме"),
        _public(3, overview="Ещё одно русское описание"),
    )
    before = set(session.scalars(public_ids(10)))
    _migration().move_russian_overviews(session.connection())
    session.commit()
    session.expire_all()
    assert set(session.scalars(public_ids(10))) == before == {1, 2, 3}
    assert session.get(Movie, 2).overview is None
