import pytest

from cinemate.db.matrix_store import MatrixStore
from cinemate.db.migration_graph import check_migration_graph
from cinemate.db.migrations import DEFAULT_MIGRATIONS_DIR


@pytest.fixture(autouse=True)
def _no_matrix_warmup(request, monkeypatch):
    """Keep the startup warm-up thread out of tests that share one in-memory SQLite connection.

    ``tests/test_api_warmup.py`` exercises the real warm-up.
    """
    if request.module.__name__.endswith("test_api_warmup"):
        return
    monkeypatch.setattr(MatrixStore, "warm", lambda self, pools: None)


def pytest_sessionstart(session):
    """Stop the run with one clear message when the migration graph is broken.

    Otherwise a duplicate migration number shows up as dozens of alembic errors.
    """
    problems = check_migration_graph(DEFAULT_MIGRATIONS_DIR / "versions")
    if problems:
        pytest.exit("Граф миграций сломан:\n" + "\n".join(problems), returncode=3)
