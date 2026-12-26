import shutil
import textwrap

import pytest
from alembic import command
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError

from cinemate.api.app import create_app
from cinemate.cli import main
from cinemate.db.migrations import (
    DEFAULT_MIGRATIONS_DIR,
    MIGRATIONS_DIR_ENV,
    SchemaNotMigratedError,
    alembic_config,
    current_revision,
    ensure_schema,
    head_revision,
    migrations_dir,
    upgrade_head,
)
from cinemate.db.models import Base
from cinemate.db.session import create_all, make_engine


def _describe(engine):
    """Tables, columns, unique constraints, indexes, FKs and checks of the schema."""
    insp = inspect(engine)
    schema = {}
    for table in sorted(insp.get_table_names()):
        if table == "alembic_version":
            continue
        schema[table] = {
            "columns": {
                c["name"]: (type(c["type"]).__name__, c["nullable"])
                for c in insp.get_columns(table)
            },
            "pk": insp.get_pk_constraint(table)["constrained_columns"],
            "unique": sorted(
                (u["name"] or "", tuple(u["column_names"]))
                for u in insp.get_unique_constraints(table)
            ),
            "indexes": sorted(
                (i["name"], tuple(i["column_names"])) for i in insp.get_indexes(table)
            ),
            "fks": sorted(
                (tuple(f["constrained_columns"]), f["referred_table"], tuple(f["referred_columns"]))
                for f in insp.get_foreign_keys(table)
            ),
            "checks": sorted(
                (c["name"], " ".join(c["sqltext"].split()))
                for c in insp.get_check_constraints(table)
            ),
        }
    return schema


@pytest.fixture
def db_url(tmp_path):
    return f"sqlite:///{tmp_path / 'm.db'}"


def test_upgrade_head_matches_create_all(tmp_path):
    migrated = make_engine(f"sqlite:///{tmp_path / 'a.db'}")
    created = make_engine(f"sqlite:///{tmp_path / 'b.db'}")
    upgrade_head(migrated)
    create_all(created)
    assert _describe(migrated) == _describe(created)
    assert set(_describe(migrated)) == set(Base.metadata.tables)
    assert current_revision(migrated) == head_revision()


def test_repeated_upgrade_changes_nothing(tmp_path):
    engine = make_engine(f"sqlite:///{tmp_path / 'a.db'}")
    upgrade_head(engine)
    before = _describe(engine)
    upgrade_head(engine)
    assert _describe(engine) == before
    assert current_revision(engine) == head_revision()


def test_stamp_existing_marks_head_without_touching_data(db_url, capsys):
    engine = make_engine(db_url)
    create_all(engine)
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO movies (title, genres) VALUES ('Alien', '[]')"))
    before = _describe(engine)
    assert current_revision(engine) is None

    assert main(["migrate", "--database-url", db_url, "--stamp-existing"]) == 0
    assert current_revision(engine) == head_revision()
    assert _describe(engine) == before
    with engine.connect() as conn:
        assert conn.execute(text("SELECT title FROM movies")).scalars().all() == ["Alien"]
    # Normal migrations work afterwards.
    assert main(["migrate", "--database-url", db_url]) == 0


def test_migrate_command_on_empty_database(db_url, capsys):
    assert main(["migrate", "--database-url", db_url]) == 0
    assert current_revision(make_engine(db_url)) == head_revision()
    assert "up to date" in capsys.readouterr().out


def test_migrate_refuses_legacy_database_without_stamp(db_url, capsys):
    create_all(make_engine(db_url))
    assert main(["migrate", "--database-url", db_url]) == 2
    assert "--stamp-existing" in capsys.readouterr().err


def test_stamp_existing_errors(db_url, capsys):
    assert main(["migrate", "--database-url", db_url, "--stamp-existing"]) == 2
    assert "no tables" in capsys.readouterr().err
    assert main(["migrate", "--database-url", db_url]) == 0
    assert main(["migrate", "--database-url", db_url, "--stamp-existing"]) == 2
    assert "already under migration control" in capsys.readouterr().err


def test_migrate_uses_database_url_env(monkeypatch, db_url):
    monkeypatch.setenv("DATABASE_URL", db_url)
    assert main(["migrate"]) == 0
    assert current_revision(make_engine(db_url)) == head_revision()


def test_migration_adding_nullable_column_keeps_rows(tmp_path, db_url):
    scripts = tmp_path / "migrations"
    shutil.copytree(DEFAULT_MIGRATIONS_DIR, scripts, ignore=shutil.ignore_patterns("__pycache__"))
    head = head_revision()
    new = f"{int(head) + 1:04d}"
    (scripts / "versions" / f"{new}_add_note.py").write_text(
        textwrap.dedent(
            f"""
            import sqlalchemy as sa
            from alembic import op

            revision = "{new}"
            down_revision = "{head}"
            branch_labels = None
            depends_on = None


            def upgrade():
                op.add_column("movies", sa.Column("note", sa.String(32), nullable=True))


            def downgrade():
                op.drop_column("movies", "note")
            """
        )
    )
    engine = make_engine(db_url)
    upgrade_head(engine)
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO movies (title, genres) VALUES ('Alien', '[]')"))
    upgrade_head(engine, scripts)
    assert current_revision(engine) == head_revision(scripts) == new
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT title, note FROM movies")).all()
    assert [tuple(r) for r in rows] == [("Alien", None)]


def test_migration_0002_adds_external_ratings_id_to_existing_database(db_url):
    engine = make_engine(db_url)
    command.upgrade(alembic_config(engine), "0001")
    assert current_revision(engine) == "0001"
    assert "external_ratings_id" not in {c["name"] for c in inspect(engine).get_columns("movies")}
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO movies (title, genres) VALUES ('Alien', '[]')"))
    assert main(["migrate", "--database-url", db_url]) == 0
    assert current_revision(engine) == head_revision()
    insp = inspect(engine)
    for table in ("movies", "users"):
        assert "external_ratings_id" in {c["name"] for c in insp.get_columns(table)}
        assert ("external_ratings_id",) in {
            tuple(u["column_names"]) for u in insp.get_unique_constraints(table)
        }
    with engine.connect() as conn:
        assert conn.execute(text("SELECT title FROM movies")).scalars().all() == ["Alien"]


def test_create_app_in_memory_works_as_before():
    app = create_app("sqlite:///:memory:")
    assert set(inspect(app.state.engine).get_table_names()) >= set(Base.metadata.tables)


def test_create_app_initialises_empty_sqlite_file(db_url):
    app = create_app(db_url)
    assert current_revision(app.state.engine) == head_revision()


def test_create_app_rejects_unmigrated_file_database(db_url):
    create_all(make_engine(db_url))
    with pytest.raises(SchemaNotMigratedError, match="--stamp-existing"):
        create_app(db_url)


def test_create_app_rejects_outdated_database(db_url):
    engine = make_engine(db_url)
    upgrade_head(engine)
    with engine.begin() as conn:
        conn.execute(text("UPDATE alembic_version SET version_num = '0000'"))
    with pytest.raises(SchemaNotMigratedError, match="cinemate migrate"):
        ensure_schema(engine)


def test_create_app_accepts_migrated_database(db_url):
    upgrade_head(make_engine(db_url))
    assert create_app(db_url).state.engine is not None


def test_serve_reports_unmigrated_database(db_url, capsys, monkeypatch):
    import uvicorn

    monkeypatch.setattr(uvicorn, "run", lambda *a, **kw: pytest.fail("must not start"))
    create_all(make_engine(db_url))
    assert main(["serve", "--database-url", db_url]) == 2
    assert "cinemate migrate" in capsys.readouterr().err


def test_migrations_dir_can_be_overridden_by_env(monkeypatch, tmp_path):
    copy = tmp_path / "elsewhere"
    shutil.copytree(DEFAULT_MIGRATIONS_DIR, copy, ignore=shutil.ignore_patterns("__pycache__"))
    monkeypatch.setenv(MIGRATIONS_DIR_ENV, str(copy))
    assert migrations_dir() == copy
    engine = make_engine(f"sqlite:///{tmp_path / 'e.db'}")
    upgrade_head(engine)
    assert current_revision(engine) == head_revision()


def test_migrations_dir_defaults_to_checkout(monkeypatch):
    monkeypatch.delenv(MIGRATIONS_DIR_ENV, raising=False)
    assert migrations_dir() == DEFAULT_MIGRATIONS_DIR
    assert (DEFAULT_MIGRATIONS_DIR / "env.py").is_file()


def test_head_revision_without_scripts_fails_clearly(tmp_path):
    empty = tmp_path / "empty"
    (empty / "versions").mkdir(parents=True)
    with pytest.raises(RuntimeError, match=MIGRATIONS_DIR_ENV):
        head_revision(empty)


def test_migration_0003_adds_title_ru_to_existing_database(db_url):
    engine = make_engine(db_url)
    command.upgrade(alembic_config(engine), "0002")
    assert "title_ru" not in {c["name"] for c in inspect(engine).get_columns("movies")}
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO movies (title, genres) VALUES ('Alien', '[]')"))
    assert main(["migrate", "--database-url", db_url]) == 0
    assert current_revision(engine) == head_revision()
    assert "title_ru" in {c["name"] for c in inspect(engine).get_columns("movies")}
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT title, title_ru FROM movies")).all()
    assert [tuple(r) for r in rows] == [("Alien", None)]


def _run(engine, sql, **params):
    with engine.begin() as conn:
        return conn.execute(text(sql), params)


def test_migration_0004_moves_ids_and_merges_tmdb_duplicates(db_url):
    engine = make_engine(db_url)
    command.upgrade(alembic_config(engine), "0003")
    for movie_id, ml, imdb, tmdb, ratings_id in [
        (1, 10, "tt1", 862, None),
        (2, 20, "tt1", 862, 5),  # duplicate of 1 (same TMDB id)
        (3, 30, None, None, None),
        (4, 40, "tt4", 99, None),
    ]:
        _run(
            engine,
            "INSERT INTO movies (id, title, genres, external_movielens_id, imdb_id, tmdb_id,"
            " external_ratings_id) VALUES (:i, 't', '[]', :ml, :imdb, :tmdb, :r)",
            i=movie_id,
            ml=ml,
            imdb=imdb,
            tmdb=tmdb,
            r=ratings_id,
        )
    _run(engine, "UPDATE movies SET overview = 'описание' WHERE id = 2")
    for user_id in (1, 2, 3):
        _run(
            engine,
            "INSERT INTO users (id, is_synthetic, created_at) VALUES (:i, 1, '2026-01-01')",
            i=user_id,
        )
    for user_id, movie_id, value, created in [
        (1, 1, 1, "2026-01-01"),
        (1, 2, -1, "2026-02-01"),  # later: wins
        (2, 1, 1, "2026-03-01"),  # later: stays
        (2, 2, -1, "2026-01-01"),
        (3, 2, 1, "2026-01-01"),  # only rated the duplicate
    ]:
        _run(
            engine,
            "INSERT INTO ratings (user_id, movie_id, value, created_at) VALUES (:u, :m, :v, :c)",
            u=user_id,
            m=movie_id,
            v=value,
            c=created,
        )
    _run(engine, "INSERT INTO seen_marks (user_id, movie_id, type) VALUES (1, 1, 'not_seen')")
    _run(engine, "INSERT INTO seen_marks (user_id, movie_id, type) VALUES (1, 2, 'watched')")
    _run(engine, "INSERT INTO seen_marks (user_id, movie_id, type) VALUES (3, 2, 'watched')")
    _run(
        engine,
        "INSERT INTO events (user_id, session_id, type, movie_id, created_at)"
        " VALUES (1, 's', 'impression', 2, '2026-01-01')",
    )

    upgrade_head(engine)

    with engine.connect() as conn:

        def rows(sql):
            return [tuple(r) for r in conn.execute(text(sql))]

        assert rows(
            "SELECT id, tmdb_type, tmdb_id, COALESCE(overview, overview_ru) FROM movies ORDER BY id"
        ) == [
            (1, "movie", 862, "описание"),
            (3, None, None, None),
            (4, "movie", 99, None),
        ]
        assert rows(
            "SELECT source, external_id, movie_id FROM movie_external_ids ORDER BY 1, 2"
        ) == [
            ("imdb", "tt1", 1),
            ("imdb", "tt4", 4),
            ("movielens", "10", 1),
            ("movielens", "20", 1),
            ("movielens", "30", 3),
            ("movielens", "40", 4),
            ("ratings_csv", "5", 1),
        ]
        assert rows("SELECT user_id, movie_id, value FROM ratings ORDER BY user_id") == [
            (1, 1, -1),
            (2, 1, 1),
            (3, 1, 1),
        ]
        assert rows("SELECT user_id, movie_id, type FROM seen_marks ORDER BY user_id") == [
            (1, 1, "watched"),
            (3, 1, "watched"),
        ]
        assert rows("SELECT movie_id FROM events") == [(1,)]
        assert rows("SELECT popularity_score FROM movies WHERE id = 1") == [(2.0,)]
    with pytest.raises(IntegrityError):
        _run(
            engine,
            "INSERT INTO movies (title, genres, tmdb_type, tmdb_id)"
            " VALUES ('x', '[]', 'movie', 862)",
        )
    with pytest.raises(IntegrityError):
        _run(
            engine,
            "INSERT INTO movies (title, genres, tmdb_type, tmdb_id) VALUES ('x', '[]', 'film', 1)",
        )
    # tv and movie ids live in separate spaces; NULL pairs may repeat
    _run(
        engine,
        "INSERT INTO movies (title, genres, tmdb_type, tmdb_id) VALUES ('x', '[]', 'tv', 862)",
    )
    _run(engine, "INSERT INTO movies (title, genres) VALUES ('y', '[]')")
    _run(engine, "INSERT INTO movies (title, genres) VALUES ('z', '[]')")


def test_migration_0005_fills_user_pool(db_url):
    engine = make_engine(db_url)
    command.upgrade(alembic_config(engine), "0004")
    insert = (
        "INSERT INTO users (id, created_at, is_synthetic, {col})"
        " VALUES ({id}, '2026-01-01', 0, {val})"
    )
    _run(engine, insert.format(col="external_ratings_id", id=1, val=7))
    _run(engine, insert.format(col="external_movielens_id", id=2, val=3))
    _run(engine, insert.format(col="email", id=3, val="NULL"))
    upgrade_head(engine)
    rows = _run(engine, "SELECT id, pool FROM users ORDER BY id").all()
    assert [tuple(r) for r in rows] == [(1, "ru"), (2, "world"), (3, "world")]
    with pytest.raises(IntegrityError):
        _run(engine, insert.format(col="pool", id=4, val="'xx'"))


def test_migration_0007_adds_tmdb_fetched_at_to_0006_database(db_url):
    engine = make_engine(db_url)
    command.upgrade(alembic_config(engine), "0006")
    assert "tmdb_fetched_at" not in {c["name"] for c in inspect(engine).get_columns("movies")}
    _run(
        engine, "INSERT INTO movies (title, genres, tmdb_type, tmdb_id) VALUES ('A', '[]', 'tv', 1)"
    )
    assert main(["migrate", "--database-url", db_url]) == 0
    assert current_revision(engine) == head_revision()
    assert "tmdb_fetched_at" in {c["name"] for c in inspect(engine).get_columns("movies")}
    rows = _run(engine, "SELECT title, tmdb_fetched_at FROM movies").all()
    assert [tuple(r) for r in rows] == [("A", None)]


def test_migration_0008_adds_tmdb_popularity_to_0007_database(db_url):
    engine = make_engine(db_url)
    command.upgrade(alembic_config(engine), "0007")
    assert "tmdb_popularity" not in {c["name"] for c in inspect(engine).get_columns("movies")}
    _run(
        engine, "INSERT INTO movies (title, genres, tmdb_type, tmdb_id) VALUES ('A', '[]', 'tv', 1)"
    )
    assert main(["migrate", "--database-url", db_url]) == 0
    assert current_revision(engine) == head_revision()
    assert "tmdb_popularity" in {c["name"] for c in inspect(engine).get_columns("movies")}
    rows = _run(engine, "SELECT title, tmdb_popularity FROM movies").all()
    assert [tuple(r) for r in rows] == [("A", None)]


def test_migration_0009_creates_catalog_sync_in_0008_database(db_url):
    engine = make_engine(db_url)
    command.upgrade(alembic_config(engine), "0008")
    assert "catalog_sync" not in inspect(engine).get_table_names()
    assert main(["migrate", "--database-url", db_url]) == 0
    assert current_revision(engine) == head_revision()
    assert {c["name"] for c in inspect(engine).get_columns("catalog_sync")} == {
        "tmdb_type",
        "changes_synced_until",
    }
    _run(engine, "INSERT INTO catalog_sync VALUES ('movie', '2026-10-27 00:00:00')")
    assert _run(engine, "SELECT tmdb_type FROM catalog_sync").all()[0][0] == "movie"


def test_migration_0010_is_a_noop_on_sqlite(db_url):
    engine = make_engine(db_url)
    command.upgrade(alembic_config(engine), "0009")
    _run(engine, "INSERT INTO movies (title, genres) VALUES ('A', '[]')")
    assert main(["migrate", "--database-url", db_url]) == 0
    assert current_revision(engine) == head_revision()
    assert not [i for i in inspect(engine).get_indexes("movies") if "trgm" in i["name"]]
    assert _run(engine, "SELECT title FROM movies").all()[0][0] == "A"
    command.downgrade(alembic_config(engine), "0009")
    assert current_revision(engine) == "0009"


def test_migration_0012_creates_user_category_prefs_in_0011_database(db_url):
    engine = make_engine(db_url)
    command.upgrade(alembic_config(engine), "0011")
    assert "user_category_prefs" not in inspect(engine).get_table_names()
    _run(
        engine,
        "INSERT INTO users (id, pool, is_synthetic, created_at) "
        "VALUES (1, 'world', 0, '2026-01-01')",
    )
    assert main(["migrate", "--database-url", db_url]) == 0
    assert current_revision(engine) == head_revision()
    columns = {c["name"] for c in inspect(engine).get_columns("user_category_prefs")}
    assert columns == {"user_id", "kind", "key", "mode", "updated_at"}
    insert = (
        "INSERT INTO user_category_prefs (user_id, kind, key, mode, updated_at) "
        "VALUES (1, :kind, '1', :mode, '2026-01-01')"
    )
    _run(engine, insert, kind="studio", mode="show")
    with pytest.raises(IntegrityError):  # unique per (user, kind, key)
        _run(engine, insert, kind="studio", mode="show")
    _run(engine, insert, kind="genre", mode="hide")  # allowed since 0025
    with pytest.raises(IntegrityError):  # no other mode exists
        _run(engine, insert, kind="anime", mode="sideways")


def test_migration_0013_adds_events_variant_keeping_rows(db_url):
    engine = make_engine(db_url)
    command.upgrade(alembic_config(engine), "0012")
    assert "variant" not in {c["name"] for c in inspect(engine).get_columns("events")}
    _run(
        engine,
        "INSERT INTO users (id, pool, is_synthetic, created_at) "
        "VALUES (1, 'world', 0, '2026-01-01')",
    )
    _run(
        engine,
        "INSERT INTO events (user_id, session_id, type, created_at) "
        "VALUES (1, 's', 'impression', '2026-01-01')",
    )
    assert main(["migrate", "--database-url", db_url]) == 0
    assert current_revision(engine) == head_revision()
    columns = {c["name"]: c for c in inspect(engine).get_columns("events")}
    assert columns["variant"]["nullable"] is True
    with engine.connect() as conn:
        assert conn.execute(text("SELECT session_id, variant FROM events")).all() == [("s", None)]


def test_migration_0014_adds_movie_details_to_existing_database(db_url):
    engine = make_engine(db_url)
    config = alembic_config(engine)
    command.upgrade(config, "0013")
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO movies (title, genres) VALUES ('Alien', '[]')"))
    command.upgrade(config, "0014")
    insp = inspect(engine)
    assert {"people", "movie_credits", "keywords", "movie_keywords"} <= set(insp.get_table_names())
    columns = {c["name"] for c in insp.get_columns("movies")}
    assert {"certification", "budget", "revenue", "tagline", "details_fetched_at"} <= columns
    with engine.begin() as conn:
        row = conn.execute(text("SELECT title, budget, details_fetched_at FROM movies")).one()
        assert tuple(row) == ("Alien", None, None)
        with pytest.raises(IntegrityError):
            conn.execute(
                text(
                    "INSERT INTO movie_credits (movie_id, person_id, role, ord) "
                    "VALUES (1, 1, 'actor', 0)"
                )
            )
    command.downgrade(config, "0013")
    assert "budget" not in {c["name"] for c in inspect(engine).get_columns("movies")}


def test_migration_0016_moves_session_tokens_to_hashed_sessions(db_url):
    import hashlib

    engine = make_engine(db_url)
    command.upgrade(alembic_config(engine), "0015")
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (session_token, created_at, is_synthetic, pool)"
                " VALUES ('tok-1', '2026-01-01', 0, 'world')"
            )
        )
        conn.execute(
            text(
                "INSERT INTO users (created_at, is_synthetic, pool)"
                " VALUES ('2026-01-01', 1, 'world')"
            )
        )
    assert main(["migrate", "--database-url", db_url]) == 0
    insp = inspect(engine)
    assert "session_token" not in {c["name"] for c in insp.get_columns("users")}
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT user_id, token_hash FROM sessions")).all()
        conn.execute(
            text(
                "INSERT INTO events (user_id, session_id, type, created_at)"
                " VALUES (1, 's', 'login', '2026-01-01')"
            )
        )
    assert [tuple(r) for r in rows] == [(1, hashlib.sha256(b"tok-1").hexdigest())]


def test_migration_0017_watchlist_adds_want_mark_and_date_keeping_rows(db_url):
    engine = make_engine(db_url)
    command.upgrade(alembic_config(engine), "0016")
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (id, created_at, is_synthetic, pool)"
                " VALUES (1, '2026-01-01', 0, 'ru')"
            )
        )
        conn.execute(text("INSERT INTO movies (id, title, genres) VALUES (1, 'Alien', '[]')"))
        conn.execute(
            text("INSERT INTO seen_marks (user_id, movie_id, type) VALUES (1, 1, 'watched')")
        )
    assert main(["migrate", "--database-url", db_url]) == 0
    with engine.begin() as conn:
        assert conn.execute(text("SELECT type, created_at FROM seen_marks")).all() == [
            ("watched", None)
        ]
        conn.execute(text("UPDATE seen_marks SET type = 'want'"))
        conn.execute(
            text(
                "INSERT INTO events (user_id, session_id, type, created_at)"
                " VALUES (1, 's', 'want', '2026-01-01')"
            )
        )
    command.downgrade(alembic_config(engine), "0016")
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM seen_marks")).scalar() == 0
        assert conn.execute(text("SELECT count(*) FROM events")).scalar() == 0
    assert "created_at" not in {c["name"] for c in inspect(engine).get_columns("seen_marks")}


def test_migration_0022_adds_save_prompt_events_and_downgrade_removes_them(db_url):
    from cinemate.db.migrations import alembic_config

    engine = make_engine(db_url)
    upgrade_head(engine)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (id, pool, created_at, is_synthetic) "
                "VALUES (1, 'ru', '2026-12-14', 0)"
            )
        )
        for type_ in ("save_prompt_shown", "save_prompt_clicked", "like"):
            conn.execute(
                text(
                    "INSERT INTO events (user_id, session_id, type, created_at) "
                    f"VALUES (1, 's', '{type_}', '2026-12-14')"
                )
            )
    command.downgrade(alembic_config(engine), "0021")
    with engine.connect() as conn:
        types = [r[0] for r in conn.execute(text("SELECT type FROM events"))]
    assert types == ["like"]
    with pytest.raises(IntegrityError), engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO events (user_id, session_id, type, created_at) "
                "VALUES (1, 's', 'save_prompt_shown', '2026-12-14')"
            )
        )


def test_migration_0025_allows_hide_and_downgrade_drops_hide_rows(db_url):
    from cinemate.db.migrations import alembic_config

    engine = make_engine(db_url)
    command.upgrade(alembic_config(engine), "0024")
    _run(
        engine,
        "INSERT INTO users (id, pool, is_synthetic, created_at) "
        "VALUES (1, 'world', 0, '2026-01-01')",
    )
    insert = (
        "INSERT INTO user_category_prefs (user_id, kind, key, mode, updated_at) "
        "VALUES (1, 'genre', :key, :mode, '2026-01-01')"
    )
    _run(engine, insert, key="1", mode="show")
    with pytest.raises(IntegrityError):
        _run(engine, insert, key="2", mode="hide")
    command.upgrade(alembic_config(engine), "0025")
    _run(engine, insert, key="2", mode="hide")
    command.downgrade(alembic_config(engine), "0024")
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT key, mode FROM user_category_prefs")).all()
    assert [tuple(r) for r in rows] == [("1", "show")]
    with pytest.raises(IntegrityError):
        _run(engine, insert, key="3", mode="hide")


def test_migration_0027_ratings_movie_index_also_when_it_exists(db_url):
    engine = make_engine(db_url)
    command.upgrade(alembic_config(engine), "0026")
    # the owner may have created it by hand before the migration
    _run(engine, "CREATE INDEX IF NOT EXISTS ix_ratings_movie_id ON ratings (movie_id)")
    assert main(["migrate", "--database-url", db_url]) == 0
    indexes = {i["name"] for i in inspect(engine).get_indexes("ratings")}
    assert "ix_ratings_movie_id" in indexes
    command.downgrade(alembic_config(engine), "0026")
    assert "ix_ratings_movie_id" not in {i["name"] for i in inspect(engine).get_indexes("ratings")}
    assert main(["migrate", "--database-url", db_url]) == 0
    assert "ix_ratings_movie_id" in {i["name"] for i in inspect(engine).get_indexes("ratings")}


def test_migration_0035_capitalizes_genre_names_and_downgrade_restores(db_url):
    engine = make_engine(db_url)
    command.upgrade(alembic_config(engine), "0034")
    _run(engine, "UPDATE genres SET name_ru = 'боевик' WHERE id = 28")
    _run(engine, "UPDATE genres SET name_ru = 'мыльная опера' WHERE id = 10766")
    command.upgrade(alembic_config(engine), "0035")

    def names() -> dict[int, str]:
        with engine.connect() as conn:
            return dict(conn.execute(text("SELECT id, name_ru FROM genres")).all())

    assert names()[28] == "Боевик"
    assert names()[10766] == "Мыльная опера"
    command.downgrade(alembic_config(engine), "0034")
    assert names()[28] == "боевик"
    assert names()[10766] == "мыльная опера"


def test_migration_0035_old_names_match_the_genre_dictionary():
    import importlib

    from cinemate.genres import GENRES

    migration = importlib.import_module("migrations.versions.0035_genre_names_capitalized")
    assert {g.id: g.name_ru for g in GENRES} == {
        i: n[:1].upper() + n[1:] for i, n in migration.OLD_NAMES.items()
    }


def test_migration_0036_fills_title_ru_for_russian_originals(db_url):
    engine = make_engine(db_url)
    command.upgrade(alembic_config(engine), "0035")
    rows = [
        (1, "Loveless", "Нелюбовь", "ru", None),
        (2, "Brigada", "Бригада", "ru", ""),
        (3, "Kept", "Оригинал", "ru", "Свой перевод"),
        (4, "French", "Le film", "fr", None),
        (5, "No original", None, "ru", None),
        (6, "Unknown", "Нелюбовь", None, None),
    ]
    for i, title, original, lang, ru in rows:
        _run(
            engine,
            "INSERT INTO movies (id, title, genres, original_title, original_language, title_ru)"
            " VALUES (:i, :t, '', :o, :l, :r)",
            i=i,
            t=title,
            o=original,
            l=lang,
            r=ru,
        )

    def titles() -> dict[int, str | None]:
        with engine.connect() as conn:
            return dict(conn.execute(text("SELECT id, title_ru FROM movies")).all())

    command.upgrade(alembic_config(engine), "0036")
    assert titles() == {
        1: "Нелюбовь",
        2: "Бригада",
        3: "Свой перевод",
        4: None,
        5: None,
        6: None,
    }
    command.downgrade(alembic_config(engine), "0035")
    assert titles()[1] is None
    assert titles()[3] == "Свой перевод"
