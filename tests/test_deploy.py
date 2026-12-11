import json
import os
import shlex
import shutil
import subprocess
import time
from pathlib import Path

import pytest

from cinemate.cli import build_parser

ROOT = Path(__file__).resolve().parent.parent
CRONTAB = ROOT / "deploy" / "crontab"
BACKUP_SH = ROOT / "deploy" / "backup.sh"


def _jobs():
    jobs = []
    for line in CRONTAB.read_text().splitlines():
        if line.strip() and not line.startswith("#"):
            fields = line.split(None, 5)
            jobs.append((" ".join(fields[:5]), shlex.split(fields[5])))
    return jobs


def test_crontab_schedule():
    schedule = {tuple(cmd[3:]): when for when, cmd in _jobs()}
    assert schedule[("bash", "/app/deploy/backup.sh")] == "0 2 * * *"
    assert schedule[("cinemate", "sync-catalog", "--changes", "--workers", "8", "--rps", "30")] == (
        "0 3 * * *"
    )
    assert schedule[("cinemate", "enrich-movies", "--workers", "8", "--rps", "30")] == "0 4 * * 0"
    assert schedule[("cinemate", "import-imdb-ratings")] == "0 5 * * 0"
    assert len(schedule) == 4


def test_crontab_jobs_are_locked_and_valid():
    for _when, command in _jobs():
        assert command[:2] == ["flock", "-n"]
        assert command[2].startswith("/tmp/") and command[2].endswith(".lock")
        if command[3] == "cinemate":
            build_parser().parse_args(command[4:])  # exits on unknown commands or options


def test_flock_skips_a_running_job(tmp_path):
    if shutil.which("flock") is None:
        pytest.skip("flock is not installed")
    lock = tmp_path / "x.lock"
    ready = tmp_path / "ready"
    # The holder signals through a file once it owns the lock; probing the lock before that
    # could make the holder itself fail to acquire it.
    holder = subprocess.Popen(
        ["flock", "-n", str(lock), "sh", "-c", f"touch {shlex.quote(str(ready))}; sleep 5"]
    )
    try:
        for _ in range(100):
            if ready.exists():
                break
            time.sleep(0.05)
        assert ready.exists()
        assert subprocess.run(["flock", "-n", str(lock), "true"]).returncode != 0
    finally:
        holder.kill()


def _fake_pg_tools(directory: Path, dump: str, restore_ok: bool) -> None:
    pg_dump = directory / "pg_dump"
    pg_dump.write_text(
        '#!/usr/bin/env bash\nwhile [ $# -gt 0 ]; do [ "$1" = --file ] && out="$2"; shift; done\n'
        f'printf %s "{dump}" > "$out"\n'
    )
    pg_restore = directory / "pg_restore"
    pg_restore.write_text(f"#!/usr/bin/env bash\nexit {0 if restore_ok else 1}\n")
    cinemate = directory / "cinemate"
    cinemate.write_text('#!/usr/bin/env bash\necho "rotate $*"\n')
    for tool in (pg_dump, pg_restore, cinemate):
        tool.chmod(0o755)


def _run_backup(tmp_path, dump="PGDMP", restore_ok=True):
    if shutil.which("bash") is None:
        pytest.skip("bash is not installed")
    tools = tmp_path / "bin"
    tools.mkdir()
    _fake_pg_tools(tools, dump, restore_ok)
    backups = tmp_path / "backups"
    env = {
        **os.environ,
        "PATH": f"{tools}:{os.environ['PATH']}",
        "DATABASE_URL": "postgresql+psycopg://u:p@db:5432/cinemate",
        "BACKUP_DIR": str(backups),
    }
    result = subprocess.run(["bash", str(BACKUP_SH)], env=env, capture_output=True, text=True)
    return result, backups


def test_backup_script_writes_dump_and_rotates(tmp_path):
    result, backups = _run_backup(tmp_path)
    assert result.returncode == 0, result.stderr
    dumps = list(backups.glob("cinemate-*.dump"))
    assert len(dumps) == 1 and dumps[0].read_text() == "PGDMP"
    assert not list(backups.glob(".*tmp"))
    assert f"rotate rotate-backups --dir {backups}" in result.stdout
    assert "backup OK" in result.stdout


def test_backup_script_rejects_empty_dump(tmp_path):
    result, backups = _run_backup(tmp_path, dump="")
    assert result.returncode != 0
    assert "empty" in result.stderr
    assert not list(backups.glob("*cinemate-*"))
    assert "rotate" not in result.stdout


def test_backup_script_rejects_unreadable_dump(tmp_path):
    result, backups = _run_backup(tmp_path, restore_ok=False)
    assert result.returncode != 0
    assert "pg_restore --list" in result.stderr
    assert not list(backups.glob("*cinemate-*"))


def _prod_compose_config(*args: str) -> str:
    env = {
        **os.environ,
        "POSTGRES_PASSWORD": "secret",
        "DOMAIN": "example.com",
        "ACME_EMAIL": "admin@example.com",
    }
    result = subprocess.run(
        [
            "docker",
            "compose",
            "-f",
            "docker-compose.yml",
            "-f",
            "docker-compose.prod.yml",
            "--profile",
            "tools",
            "config",
            *args,
        ],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
    )
    if (
        result.returncode != 0
        and "compose" in result.stderr
        and "not a docker command" in (result.stderr)
    ):
        pytest.skip("docker compose plugin is not installed")
    assert result.returncode == 0, result.stderr
    return result.stdout


@pytest.mark.skipif(shutil.which("docker") is None, reason="docker is not installed")
def test_prod_compose_config_is_valid():
    config = _prod_compose_config()
    assert "scheduler:" in config
    assert "target: scheduler" in config


@pytest.mark.skipif(shutil.which("docker") is None, reason="docker is not installed")
def test_scheduler_entrypoint_is_the_absolute_supercronic_path():
    # As PID 1 supercronic re-executes itself from argv[0] without a PATH lookup, so a bare
    # "supercronic" crash-loops with "Failed to fork exec: no such file or directory".
    services = json.loads(_prod_compose_config("--format", "json"))["services"]
    binary = services["scheduler"]["entrypoint"][0]
    assert binary == "/usr/local/bin/supercronic"
    assert f"-o {binary}" in (ROOT / "Dockerfile").read_text()  # where the image installs it


@pytest.mark.skipif(shutil.which("docker") is None, reason="docker is not installed")
def test_prod_images_come_from_ghcr_at_the_requested_tag(monkeypatch):
    monkeypatch.setenv("CINEMATE_TAG", "sha-0123456789ab")
    services = json.loads(_prod_compose_config("--format", "json"))["services"]
    expected = {
        "api": "cinemate-app",
        "app": "cinemate-app",
        "scheduler": "cinemate-scheduler",
        "frontend": "cinemate-frontend",
    }
    for service, image in expected.items():
        assert services[service]["image"] == f"ghcr.io/bobrovpavel/{image}:sha-0123456789ab"


@pytest.mark.skipif(shutil.which("docker") is None, reason="docker is not installed")
def test_prod_images_default_to_the_main_tag(monkeypatch):
    monkeypatch.delenv("CINEMATE_TAG", raising=False)
    services = json.loads(_prod_compose_config("--format", "json"))["services"]
    for service in ("api", "app", "scheduler", "frontend"):
        assert services[service]["image"].endswith(":main")
