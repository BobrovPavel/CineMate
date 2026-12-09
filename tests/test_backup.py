from datetime import date, timedelta

from cinemate.backup import rotate_backups, select_backups_to_keep
from cinemate.cli import main


def _make_dumps(directory, start, days):
    for i in range(days):
        (directory / f"cinemate-{start + timedelta(days=i):%Y%m%d}.dump").write_bytes(b"x")


def test_keeps_seven_daily_and_four_sundays(tmp_path):
    start = date(2026, 10, 1)  # a Thursday
    _make_dumps(tmp_path, start, 70)  # 2026-10-01 .. 2026-12-09 (Wednesday)
    (tmp_path / "notes.txt").write_text("keep me")
    (tmp_path / "cinemate-20261301.dump").write_bytes(b"x")  # not a date
    (tmp_path / ".cinemate-20261209.dump.tmp").write_bytes(b"x")

    removed = rotate_backups(tmp_path)

    left = {p.name for p in tmp_path.glob("cinemate-2026[01]*.dump")} - {"cinemate-20261301.dump"}
    daily = {f"cinemate-202612{d:02d}.dump" for d in range(3, 10)}
    sundays = {f"cinemate-{d}.dump" for d in ("20261206", "20261129", "20261122", "20261115")}
    assert left == daily | sundays
    assert len(removed) == 70 - len(daily | sundays)
    assert (tmp_path / "notes.txt").exists()
    assert (tmp_path / "cinemate-20261301.dump").exists()
    assert (tmp_path / ".cinemate-20261209.dump.tmp").exists()


def test_nothing_removed_when_few_files(tmp_path):
    _make_dumps(tmp_path, date(2026, 12, 1), 5)
    assert rotate_backups(tmp_path) == []
    assert len(list(tmp_path.iterdir())) == 5


def test_empty_directory(tmp_path):
    assert rotate_backups(tmp_path) == []


def test_select_ignores_duplicates_and_custom_limits():
    days = [date(2026, 12, 6), date(2026, 12, 6), date(2026, 12, 7)]
    assert select_backups_to_keep(days, keep_daily=1, keep_weekly=1) == {
        date(2026, 12, 7),
        date(2026, 12, 6),
    }


def test_cli_rotate_backups(tmp_path, capsys):
    _make_dumps(tmp_path, date(2026, 12, 1), 9)  # Tue 12-01 .. Wed 12-09; Sunday 12-06 kept
    assert main(["rotate-backups", "--dir", str(tmp_path)]) == 0
    out = capsys.readouterr().out
    assert "removed 2 old dump(s)" in out
    assert not (tmp_path / "cinemate-20261201.dump").exists()
    assert (tmp_path / "cinemate-20261206.dump").exists()


def test_cli_rotate_backups_missing_directory(tmp_path, capsys):
    assert main(["rotate-backups", "--dir", str(tmp_path / "nope")]) == 1
    assert "error" in capsys.readouterr().err
