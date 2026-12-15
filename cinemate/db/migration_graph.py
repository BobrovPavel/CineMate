"""Static check of the Alembic revision graph (reads files only, no database).

Two PRs that each add a migration with the next number are both green against main, and
together break it. This check turns that into one clear error with a recipe.
"""

import re
from collections import defaultdict
from pathlib import Path

_FILE_RE = re.compile(r"^(\d+)_.+\.py$")
_REVISION_RE = re.compile(r"""^revision\s*(?::[^=\n]+)?=\s*["']([^"']+)["']""", re.MULTILINE)
_DOWN_RE = re.compile(
    r"""^down_revision\s*(?::[^=\n]+)?=\s*(None|["']([^"']+)["'])""", re.MULTILINE
)
_DOC = "См. docs/DEPLOY.md, «Конфликт номеров миграций»."


def _next_number(numbers: list[str]) -> str:
    width = max((len(n) for n in numbers), default=4)
    top = max((int(n) for n in numbers if n.isdigit()), default=0)
    return str(top + 1).zfill(width)


def check_migration_graph(versions_dir: Path) -> list[str]:
    """Return human-readable problems with the migration files; an empty list means OK."""
    problems: list[str] = []
    by_revision: dict[str, list[str]] = defaultdict(list)
    children: dict[str, list[str]] = defaultdict(list)
    revisions: list[str] = []

    for path in sorted(Path(versions_dir).glob("*.py")):
        match = _FILE_RE.match(path.name)
        if match is None:
            continue
        source = path.read_text(encoding="utf-8")
        rev_match = _REVISION_RE.search(source)
        down_match = _DOWN_RE.search(source)
        if rev_match is None or down_match is None:
            problems.append(f"В {path.name} не найдены revision / down_revision.")
            continue
        revision, down = rev_match.group(1), down_match.group(2)
        revisions.append(revision)
        by_revision[revision].append(path.name)
        if down is not None:
            children[down].append(path.name)
        if match.group(1) != revision:
            problems.append(
                f"Номер в имени файла {path.name} ({match.group(1)}) не совпадает с "
                f'revision = "{revision}" внутри. Приведите их к одному номеру. {_DOC}'
            )

    next_number = _next_number(revisions)
    for revision, names in by_revision.items():
        if len(names) > 1:
            problems.append(
                f"Две миграции с номером {revision}: {' и '.join(names)}. Переименуйте ту, "
                f"что ещё не выложена на сервер (обычно — из вашего PR), в {next_number}: имя "
                f'файла, revision = "{next_number}", down_revision = "{revision}", строки '
                f"Revision ID / Revises. {_DOC}"
            )
    for parent, names in children.items():
        if len(names) > 1 and len(by_revision.get(parent, [])) == 1:
            problems.append(
                f"Несколько голов миграций: {' и '.join(names)} идут после {parent}. "
                f"Переименуйте ту, что ещё не выложена на сервер, в {next_number}, "
                f"с down_revision на последнюю миграцию цепочки. {_DOC}"
            )
    return problems
