import textwrap

from cinemate.db.migration_graph import check_migration_graph
from cinemate.db.migrations import DEFAULT_MIGRATIONS_DIR


def _write(folder, name, revision, down):
    down_src = "None" if down is None else f'"{down}"'
    (folder / name).write_text(
        textwrap.dedent(
            f'''\
            """Doc.

            Revision ID: {revision}
            """

            revision: str = "{revision}"
            down_revision: str | None = {down_src}
            '''
        )
    )


def test_real_graph_is_valid():
    assert check_migration_graph(DEFAULT_MIGRATIONS_DIR / "versions") == []


def test_valid_chain(tmp_path):
    _write(tmp_path, "0001_a.py", "0001", None)
    _write(tmp_path, "0002_b.py", "0002", "0001")
    assert check_migration_graph(tmp_path) == []


def test_duplicate_number_names_files_and_next_number(tmp_path):
    _write(tmp_path, "0001_a.py", "0001", None)
    _write(tmp_path, "0002_b.py", "0002", "0001")
    _write(tmp_path, "0002_c.py", "0002", "0001")
    text = "\n".join(check_migration_graph(tmp_path))
    assert "0002_b.py" in text and "0002_c.py" in text
    assert "в 0003" in text
    assert "docs/DEPLOY.md" in text


def test_two_heads(tmp_path):
    _write(tmp_path, "0001_a.py", "0001", None)
    _write(tmp_path, "0002_b.py", "0002", "0001")
    _write(tmp_path, "0003_c.py", "0003", "0001")
    text = "\n".join(check_migration_graph(tmp_path))
    assert "голов" in text and "0002_b.py" in text and "0003_c.py" in text


def test_file_name_does_not_match_revision(tmp_path):
    _write(tmp_path, "0001_a.py", "0001", None)
    _write(tmp_path, "0002_b.py", "0003", "0001")
    text = "\n".join(check_migration_graph(tmp_path))
    assert "0002_b.py" in text and "0003" in text


def test_non_migration_files_ignored(tmp_path):
    _write(tmp_path, "0001_a.py", "0001", None)
    (tmp_path / "__init__.py").write_text("")
    assert check_migration_graph(tmp_path) == []
