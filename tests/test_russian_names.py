"""Russian names of people and franchises, age ratings of two countries (issue #411)."""

import json
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from cinemate.api.app import create_app
from cinemate.cli import main
from cinemate.db.details import apply_extended, certification_for
from cinemate.db.migrations import alembic_config
from cinemate.db.models import Collection, Movie, Person
from cinemate.db.russian_names import (
    fill_collection_names,
    fill_people_names,
    names_coverage,
)
from cinemate.db.session import create_all, make_engine
from cinemate.db.text import is_cyrillic_name
from cinemate.tmdb import TmdbClient, TmdbDetails, TmdbError
from cinemate.wikidata import WikidataError, fetch_russian_names


@pytest.fixture
def session():
    engine = make_engine("sqlite:///:memory:")
    create_all(engine)
    with Session(engine) as s:
        yield s


def _people(session, *ids):
    session.add_all(Person(id=i, name=f"Person {i}") for i in ids)
    session.commit()


def test_is_cyrillic_name():
    assert is_cyrillic_name("Том Хэнкс")
    assert is_cyrillic_name("Жан-Клод Ван Дамм")
    assert is_cyrillic_name("Дэвид О’Хара")
    assert not is_cyrillic_name("Tom Hanks")
    assert not is_cyrillic_name("Том Hanks")
    assert not is_cyrillic_name("")
    assert not is_cyrillic_name(None)


def test_russian_person_name_is_saved_and_latin_is_not(session):
    _people(session, 1, 2, 3)
    stats = fill_people_names(
        session, lambda ids: {1: "Том Хэнкс", 2: "Tom Cruise"}, pause=0, report=None
    )
    assert (stats.checked, stats.filled) == (3, 1)
    names = dict(session.execute(select(Person.id, Person.name_ru)).all())
    assert names == {1: "Том Хэнкс", 2: None, 3: None}  # no translation is not an error


def test_repeat_run_asks_only_for_missing_people(session):
    _people(session, 1, 2)
    asked = []

    def fetch(ids):
        asked.append(list(ids))
        return {1: "Иван Иванов"}

    fill_people_names(session, fetch, pause=0)
    assert fill_people_names(session, fetch, pause=0).checked == 0  # 2 was just looked up
    old = datetime.now(UTC) - timedelta(days=100)
    session.execute(text("UPDATE people SET name_ru_checked_at = :t"), {"t": old})
    session.commit()
    fill_people_names(session, fetch, pause=0)
    assert asked == [[1, 2], [2]]


def test_people_in_batches_and_limit(session, monkeypatch):
    monkeypatch.setattr("cinemate.db.russian_names.NAMES_BATCH", 2)
    _people(session, 1, 2, 3, 4, 5)
    batches, pauses = [], []
    stats = fill_people_names(
        session, lambda ids: batches.append(list(ids)) or {}, limit=3, pause=7, sleep=pauses.append
    )
    assert batches == [[1, 2], [3]] and pauses == [7] and stats.checked == 3


def test_fetch_error_keeps_earlier_batches(session, monkeypatch):
    monkeypatch.setattr("cinemate.db.russian_names.NAMES_BATCH", 1)
    _people(session, 1, 2)

    def fetch(ids):
        if ids == [2]:
            raise WikidataError("down")
        return {1: "Иван"}

    with pytest.raises(WikidataError):
        fill_people_names(session, fetch, pause=0)
    session.expire_all()
    assert session.get(Person, 1).name_ru == "Иван"
    assert session.get(Person, 2).name_ru_checked_at is None


def test_fetch_russian_names_parses_and_drops_ambiguous():
    bindings = [
        {"tmdb": {"value": "1"}, "label": {"value": "Один"}},
        {"tmdb": {"value": "2"}, "label": {"value": "Два"}},
        {"tmdb": {"value": "2"}, "label": {"value": "Другой"}},
        {"tmdb": {"value": "x"}, "label": {"value": "Мусор"}},
    ]
    urls = []

    def http_get(url, headers):
        urls.append(url)
        return 200, json.dumps({"results": {"bindings": bindings}}).encode(), None

    assert fetch_russian_names([1, 2, 1], http_get) == {1: "Один"}
    assert len(urls) == 1 and "P4985" in urls[0]
    assert fetch_russian_names([], http_get) == {}
    with pytest.raises(ValueError):
        fetch_russian_names(range(1000), http_get)


def _tmdb(names):
    def http_get(url):
        cid = int(url.split("/collection/")[1].split("?")[0])
        assert "language=ru-RU" in url
        name = names[cid]
        if isinstance(name, Exception):
            raise name
        if name is None:
            return 404, b"{}"
        return 200, json.dumps({"id": cid, "name": name}).encode()

    return TmdbClient("k", http_get=http_get)


def test_collection_names(session):
    session.add_all(Collection(id=i, name=f"Saga {i}") for i in (1, 2, 3, 4, 5))
    session.commit()
    client = _tmdb(
        {1: "Гарри Поттер", 2: "Toy Story Collection", 3: None, 4: "", 5: TmdbError("x")}
    )
    stats = fill_collection_names(session, client, workers=1)
    assert (stats.checked, stats.filled, stats.failed) == (4, 1, 1)
    session.expire_all()
    assert session.get(Collection, 1).name_ru == "Гарри Поттер"
    assert session.get(Collection, 2).name_ru is None  # English fallback of TMDB is not stored
    assert session.get(Collection, 5).name_ru_checked_at is None  # failed: asked again next run
    again = fill_collection_names(session, _tmdb({5: "Сага"}), workers=1)
    assert (again.checked, again.filled) == (1, 1)


def test_coverage(session):
    _people(session, 1, 2)
    session.add(Collection(id=1, name="A", name_ru="Б"))
    session.get(Person, 1).name_ru = "Имя"
    session.commit()
    cov = names_coverage(session)
    assert (cov.people, cov.people_ru, cov.collections, cov.collections_ru) == (2, 1, 1, 1)


# --- age ratings of two countries -------------------------------------------------------------

RELEASES = {
    "results": [
        {"iso_3166_1": "US", "release_dates": [{"certification": "PG-13"}]},
        {"iso_3166_1": "RU", "release_dates": [{"certification": "12+"}]},
    ]
}


def _details_client(releases):
    payload = {"id": 10, "title": "M", "release_dates": releases}
    return TmdbClient("k", http_get=lambda url: (200, json.dumps(payload).encode()))


def test_one_answer_gives_both_ratings():
    details = _details_client(RELEASES).fetch_details("movie", 10, extended=True)
    assert (details.certification_us, details.certification_ru) == ("PG-13", "12+")
    only_us = _details_client({"results": RELEASES["results"][:1]}).fetch_details(
        "movie", 10, extended=True
    )
    assert (only_us.certification_us, only_us.certification_ru) == ("PG-13", None)


def test_ratings_are_stored_and_chosen_by_language(session):
    movie = Movie(id=1, title="M", genres=[])
    session.add(movie)
    session.flush()
    details = TmdbDetails(
        tmdb_type="movie",
        tmdb_id=10,
        title="M",
        original_title=None,
        year=None,
        poster_path=None,
        runtime=None,
        extended=True,
        certification_us="PG-13",
        certification_ru="12+",
    )
    apply_extended(session, movie, details)
    assert (movie.certification_us, movie.certification_ru) == ("PG-13", "12+")
    assert certification_for(movie, "ru") == "12+"
    assert certification_for(movie, "en") == "PG-13"
    assert certification_for(movie, None) == "PG-13"


def test_missing_russian_rating_falls_back_to_american():
    movie = Movie(title="M", certification_us="R")
    assert certification_for(movie, "ru") == "R"
    assert certification_for(Movie(title="M", certification_ru="16+"), "en") is None
    assert certification_for(Movie(title="M"), "ru") is None


def test_movie_page_follows_language():
    app = create_app("sqlite:///:memory:")
    with app.state.session_factory() as s:
        s.add(Movie(id=1, title="M", genres=[], certification_us="PG-13", certification_ru="12+"))
        s.commit()
    from fastapi.testclient import TestClient

    with TestClient(app) as client:
        assert client.post("/api/session").status_code == 200
        ru = client.get("/api/movies/1", headers={"Accept-Language": "ru"}).json()
        en = client.get("/api/movies/1", headers={"Accept-Language": "en"}).json()
    assert (ru["certification"], en["certification"]) == ("12+", "PG-13")


def test_migration_keeps_saved_ratings(tmp_path):
    from alembic import command

    engine = make_engine(f"sqlite:///{tmp_path / 'm.db'}")
    config = alembic_config(engine)
    command.upgrade(config, "0027")
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO movies (title, genres, certification, certification_country) VALUES "
                "('A', '[]', 'R', 'US'), ('B', '[]', '16+', 'RU'), ('C', '[]', NULL, NULL)"
            )
        )
        conn.execute(text("INSERT INTO people (id, name) VALUES (1, 'P')"))
    command.upgrade(config, "0028")
    with engine.connect() as conn:
        rows = conn.execute(
            text("SELECT title, certification_us, certification_ru FROM movies ORDER BY title")
        ).all()
        assert [tuple(r) for r in rows] == [("A", "R", None), ("B", None, "16+"), ("C", None, None)]
        assert conn.execute(text("SELECT name_ru FROM people")).scalar() is None
    command.downgrade(config, "0027")


def test_cli_requires_key_only_for_collections(monkeypatch, tmp_path, capsys):
    monkeypatch.delenv("TMDB_API_KEY", raising=False)
    url = f"sqlite:///{tmp_path / 'c.db'}"
    assert main(["fill-russian-names", "--database-url", url]) == 2
    assert "TMDB_API_KEY" in capsys.readouterr().err
    monkeypatch.setattr("cinemate.cli.fill_people_names", lambda *a, **k: _Stats())
    assert main(["fill-russian-names", "--only", "people", "--database-url", url]) == 0
    out = capsys.readouterr().out
    assert "coverage: people 0/0, collections 0/0" in out


class _Stats:
    checked = 3
    filled = 2
    failed = 0
