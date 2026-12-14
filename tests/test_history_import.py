import io
import time
import zipfile

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from cinemate.api.app import create_app
from cinemate.db.models import Event, ImportJob, Movie, MovieExternalId, Rating, SeenMark
from cinemate.services import history_import
from cinemate.tmdb import TmdbSearchItem

IMDB_HEADER = "Const,Your Rating,Date Rated,Title,Original Title,URL,Title Type,Year\n"
LB_RATINGS = "Date,Name,Year,Letterboxd URI,Rating\n"
LB_WATCHED = "Date,Name,Year,Letterboxd URI\n"


def _imdb(rows):
    return (
        IMDB_HEADER + "".join(f"{c},{r},2020-01-01,T,T,u,Movie,2000\n" for c, r in rows)
    ).encode()


def _zip(files):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, content in files.items():
            archive.writestr(name, content)
    return buffer.getvalue()


@pytest.fixture
def app():
    app = create_app("sqlite:///:memory:")
    with app.state.session_factory() as session:
        for i in range(1, 31):
            session.add(Movie(id=i, title=f"Film {i}", year=2000 + i % 5, title_ru=f"Фильм {i}"))
            session.add(MovieExternalId(source="imdb", external_id=f"tt{i:07d}", movie_id=i))
        session.commit()
    return app


@pytest.fixture
def client(app):
    with TestClient(app) as client:
        client.post("/api/session")
        yield client


def _post(client, data, **params):
    return client.post(
        "/api/import", content=data, params=params, headers={"Content-Type": "text/csv"}
    )


def _ratings(app):
    with app.state.session_factory() as session:
        return {r.movie_id: r.value for r in session.scalars(select(Rating))}


def _marks(app):
    with app.state.session_factory() as session:
        return {m.movie_id: m.type for m in session.scalars(select(SeenMark))}


def test_requires_session(app):
    with TestClient(app) as anonymous:
        assert _post(anonymous, _imdb([("tt0000001", 8)])).status_code == 401
        assert anonymous.get("/api/import/1").status_code == 401


def test_imdb_import_fixed_thresholds_under_20_ratings(app, client):
    rows = [("tt0000001", 9), ("tt0000002", 7), ("tt0000003", 5), ("tt0000004", 4)]
    rows += [("tt0000005", 1), ("tt0000999", 8)]
    response = _post(client, _imdb(rows))
    assert response.status_code == 202
    job = client.get(f"/api/import/{response.json()['id']}").json()
    assert job["status"] == "done"
    assert (job["total"], job["processed"], job["found"], job["not_found"]) == (6, 6, 5, 1)
    assert job["imported"] == 5
    assert job["unmatched"] == [{"title": "T", "year": 2000, "reason": "not_found"}]
    assert _ratings(app) == {1: 1, 2: 1, 4: -1, 5: -1}
    assert _marks(app) == {3: "watched"}


def test_imdb_header_case_is_ignored(app, client):
    data = b"CONST,YOUR RATING\ntt0000001,9\n"
    assert _post(client, data).status_code == 202
    assert _ratings(app) == {1: 1}


def test_relative_mean_from_20_ratings(app, client):
    # mean 5.45: 10 -> like, 1 -> dislike, 5 (within 0.5) -> only "watched"
    rows = [(f"tt{i:07d}", 10) for i in range(1, 10)] + [(f"tt{i:07d}", 1) for i in range(10, 19)]
    rows += [("tt0000019", 5), ("tt0000020", 5)]
    assert _post(client, _imdb(rows)).status_code == 202
    ratings = _ratings(app)
    assert {m for m, v in ratings.items() if v == 1} == set(range(1, 10))
    assert {m for m, v in ratings.items() if v == -1} == set(range(10, 19))
    assert _marks(app) == {19: "watched", 20: "watched"}


def test_existing_ratings_are_kept_and_repeat_import_adds_nothing(app, client):
    client.post("/api/ratings", json={"movie_id": 1, "value": -1})
    data = _imdb([("tt0000001", 10), ("tt0000002", 10)])
    first = client.get(f"/api/import/{_post(client, data).json()['id']}").json()
    assert (first["imported"], first["already_rated"]) == (1, 1)
    second = client.get(f"/api/import/{_post(client, data).json()['id']}").json()
    assert (second["imported"], second["already_rated"]) == (0, 2)
    assert _ratings(app) == {1: -1, 2: 1}


def test_existing_seen_mark_is_not_overwritten(app, client):
    client.post("/api/seen", json={"movie_id": 3, "type": "not_interested"})
    assert _post(client, _imdb([("tt0000003", 5)])).status_code == 202
    assert _marks(app) == {3: "not_interested"}


def test_letterboxd_zip_reads_only_ratings_and_watched(app, client, monkeypatch):
    archive = _zip(
        {
            "ratings.csv": LB_RATINGS
            + "2020-01-01,Film 1,2001,u,4.5\n2020-01-01,Film 2,2002,u,1\n"
            + "2020-01-01,Film 3,2003,u,3\n2020-01-01,Nowhere,1999,u,5\n",
            "watched.csv": LB_WATCHED + "2020-01-01,Film 4,2004,u\n2020-01-01,Film 1,2001,u\n",
            "profile.csv": "Username,Email\nbob,bob@example.com\n",
            "diary.csv": "junk",
            "lists/ratings.csv": "junk",
        }
    )
    opened = []
    original = zipfile.ZipFile.open

    def spy(self, name, *args, **kwargs):
        opened.append(getattr(name, "filename", name))
        return original(self, name, *args, **kwargs)

    monkeypatch.setattr(zipfile.ZipFile, "open", spy)
    job = client.get(f"/api/import/{_post(client, archive).json()['id']}").json()
    assert sorted(opened) == ["ratings.csv", "watched.csv"]
    assert job["source"] == "letterboxd"
    assert (job["total"], job["found"], job["not_found"]) == (5, 4, 1)
    assert job["unmatched"][0]["title"] == "Nowhere"
    assert _ratings(app) == {1: 1, 2: -1}
    assert _marks(app) == {3: "watched", 4: "watched"}


def test_letterboxd_plain_ratings_csv_and_ambiguous_titles(app, client):
    with app.state.session_factory() as session:
        session.add_all(
            [Movie(id=100, title="Twin", year=1990), Movie(id=101, title="Twin", year=1990)]
        )
        session.commit()
    data = (LB_RATINGS + "d,Twin,1990,u,5\nd,Film 1,2001,u,5\nd,Film 2,,u,5\n").encode()
    job = client.get(f"/api/import/{_post(client, data).json()['id']}").json()
    reasons = {u["title"]: u["reason"] for u in job["unmatched"]}
    assert reasons == {"Twin": "ambiguous", "Film 2": "no_year"}
    assert _ratings(app) == {1: 1}


def test_letterboxd_matches_russian_title_and_punctuation(app, client):
    with app.state.session_factory() as session:
        session.add(Movie(id=200, title="Spider-Man", year=2002, title_ru="Человек-паук"))
        session.commit()
    data = (LB_RATINGS + "d,Spider Man,2002,u,5\n").encode()
    assert _post(client, data).status_code == 202
    assert _ratings(app) == {200: 1}


def test_letterboxd_search_through_tmdb_when_not_in_catalog(app):
    class Client:
        def search(self, query, language, page=1):
            return [TmdbSearchItem("movie", 77, "Fresh", "Fresh", 2010, None)]

        def find_by_imdb(self, imdb_id):
            return None

    app.state.tmdb_client = Client()
    imported = []
    import cinemate.services.history_import as module

    def fake_import(session, client, pair):
        movie = Movie(id=300, title="Fresh", year=2010, tmdb_type=pair[0], tmdb_id=pair[1])
        session.add(movie)
        session.flush()
        imported.append(pair)
        return movie

    module._import = fake_import
    try:
        with TestClient(app) as client:
            client.post("/api/session")
            data = (LB_RATINGS + "d,Fresh,2010,u,5\n").encode()
            assert _post(client, data).status_code == 202
    finally:
        module._import = history_import._import
    assert imported == [("movie", 77)]
    assert _ratings(app) == {300: 1}


def test_event_and_matrix_invalidation(app, client):
    invalidated = []
    app.state.matrix_store.invalidate = invalidated.append
    assert _post(client, _imdb([("tt0000001", 9), ("tt0000999", 9)])).status_code == 202
    with app.state.session_factory() as session:
        event = session.scalars(select(Event).where(Event.type == "ratings_imported")).one()
    assert event.payload == {"source": "imdb", "rows": 2, "found": 1, "imported": 1}
    assert invalidated == ["world"]


@pytest.mark.parametrize(
    "data",
    [
        b"",
        b"\xff\xfe\x00bad",
        b"Name,Value\nx,1\n",
        b"Const,Your Rating\ntt0000001,eleven\n",
        b"Const,Your Rating\nnot-an-id,5\n",
        b"Const,Your Rating\ntt0000001,11\n",
        b"Const,Other\ntt0000001,5\n",
        b"Const,Your Rating\n",
        (LB_RATINGS + "d,Film 1,2001,u,9\n").encode(),
        b"PK\x03\x04not really a zip",
        _zip({"profile.csv": "Email\nbob@example.com\n"}),
    ],
)
def test_broken_files_give_422_and_create_no_job(app, client, data):
    assert _post(client, data).status_code == 422
    with app.state.session_factory() as session:
        assert session.scalars(select(ImportJob)).all() == []


def test_source_mismatch_is_422(client):
    assert _post(client, _imdb([("tt0000001", 8)]), source="letterboxd").status_code == 422
    assert _post(client, _imdb([("tt0000001", 8)]), source="kinopoisk").status_code == 422
    assert _post(client, _zip({"ratings.csv": LB_RATINGS}), source="imdb").status_code == 422


def test_size_limit_is_413(client, monkeypatch):
    monkeypatch.setattr("cinemate.api.routes.MAX_BYTES", 100)
    assert _post(client, b"x" * 101).status_code == 413


def test_size_limit_without_content_length_is_413(client, monkeypatch):
    monkeypatch.setattr("cinemate.api.routes.MAX_BYTES", 100)

    def chunks():
        yield b"x" * 60
        yield b"x" * 60

    assert client.post("/api/import", content=chunks()).status_code == 413


def test_zip_member_over_limit_is_413(client, monkeypatch):
    monkeypatch.setattr(history_import, "MAX_BYTES", 200)
    archive = _zip({"ratings.csv": LB_RATINGS + "d,Film 1,2001,u,5\n" * 50})
    assert len(archive) < 200
    assert _post(client, archive).status_code == 413


def test_row_limit_is_413(client, monkeypatch):
    monkeypatch.setattr(history_import, "MAX_ROWS", 3)
    rows = [(f"tt{i:07d}", 8) for i in range(1, 5)]
    assert _post(client, _imdb(rows)).status_code == 413
    ok = _imdb(rows[:3])
    assert _post(client, ok).status_code == 202


def test_three_imports_a_day(client):
    data = _imdb([("tt0000001", 8)])
    for _ in range(3):
        assert _post(client, data).status_code == 202
    assert _post(client, data).status_code == 429


def test_old_imports_do_not_count(app, client):
    data = _imdb([("tt0000001", 8)])
    for _ in range(3):
        assert _post(client, data).status_code == 202
    from datetime import UTC, datetime, timedelta

    with app.state.session_factory() as session:
        for job in session.scalars(select(ImportJob)):
            job.created_at = datetime.now(UTC) - timedelta(days=2)
        session.commit()
    assert _post(client, data).status_code == 202


def test_job_is_private_to_its_owner(app, client):
    job_id = _post(client, _imdb([("tt0000001", 8)])).json()["id"]
    with TestClient(app) as other:
        other.post("/api/session")
        assert other.get(f"/api/import/{job_id}").status_code == 404
    assert client.get("/api/import/9999").status_code == 404


def test_failure_marks_job_failed(app, client, monkeypatch):
    def boom(*args, **kwargs):
        raise RuntimeError("secret detail")

    monkeypatch.setattr(history_import, "_match", boom)
    job_id = _post(client, _imdb([("tt0000001", 8)])).json()["id"]
    job = client.get(f"/api/import/{job_id}").json()
    assert job["status"] == "failed"
    assert job["error"] == "import failed"


def test_file_is_not_stored(app, client, tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    assert _post(client, _imdb([("tt0000001", 8)])).status_code == 202
    assert list(tmp_path.iterdir()) == []


def test_thousand_rows_within_a_minute(app, client):
    with app.state.session_factory() as session:
        session.add_all(
            Movie(id=1000 + i, title=f"Bulk {i}", year=1980 + i % 40) for i in range(1000)
        )
        session.commit()
    rows = "".join(f"d,Bulk {i},{1980 + i % 40},u,{1 + i % 5}\n" for i in range(1000))
    started = time.monotonic()
    response = _post(client, (LB_RATINGS + rows).encode())
    assert response.status_code == 202
    assert time.monotonic() - started < 60
    job = client.get(f"/api/import/{response.json()['id']}").json()
    assert (job["status"], job["found"], job["not_found"]) == ("done", 1000, 0)
