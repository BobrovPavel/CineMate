"""Rotation of the daily database dumps ``cinemate-YYYYMMDD.dump`` (used by deploy/backup.sh)."""

import re
from datetime import date
from pathlib import Path

BACKUP_PATTERN = re.compile(r"^cinemate-(\d{4})(\d{2})(\d{2})\.dump$")
SUNDAY = 6  # date.weekday()


def _backup_date(name: str) -> date | None:
    match = BACKUP_PATTERN.match(name)
    if match is None:
        return None
    try:
        return date(*(int(part) for part in match.groups()))
    except ValueError:
        return None


def select_backups_to_keep(
    dates: list[date], keep_daily: int = 7, keep_weekly: int = 4
) -> set[date]:
    """The ``keep_daily`` newest dates plus the ``keep_weekly`` newest Sundays among ``dates``."""
    newest_first = sorted(set(dates), reverse=True)
    keep = set(newest_first[:keep_daily])
    keep.update([d for d in newest_first if d.weekday() == SUNDAY][:keep_weekly])
    return keep


def rotate_backups(directory: Path, keep_daily: int = 7, keep_weekly: int = 4) -> list[Path]:
    """Delete the dumps in ``directory`` outside the retention set; return the deleted paths.

    Only files named ``cinemate-YYYYMMDD.dump`` are considered; anything else stays untouched.
    """
    found = {}
    for path in directory.iterdir():
        day = _backup_date(path.name)
        if day is not None and path.is_file():
            found[day] = path
    keep = select_backups_to_keep(list(found), keep_daily, keep_weekly)
    removed = []
    for day in sorted(found):
        if day not in keep:
            found[day].unlink()
            removed.append(found[day])
    return removed
