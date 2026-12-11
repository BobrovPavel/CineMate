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


DEPLOY_SH = ROOT / "deploy" / "deploy.sh"


def _git(cwd: Path, *args: str) -> str:
    env = {
        **os.environ,
        "GIT_AUTHOR_NAME": "t",
        "GIT_AUTHOR_EMAIL": "t@example.com",
        "GIT_COMMITTER_NAME": "t",
        "GIT_COMMITTER_EMAIL": "t@example.com",
    }
    out = subprocess.run(
        ["git", *args], cwd=cwd, env=env, check=True, capture_output=True, text=True
    )
    return out.stdout.strip()


class DeployEnv:
    """A server checkout (clone of a local origin) with fake docker and curl on PATH."""

    def __init__(self, tmp_path: Path, new_migration: bool, new_caddyfile: bool = False):
        self.tmp = tmp_path
        origin = tmp_path / "origin"
        origin.mkdir()
        _git(origin, "init", "-q", "-b", "main")
        (origin / "migrations" / "versions").mkdir(parents=True)
        (origin / "deploy").mkdir()
        (origin / "migrations" / "versions" / "a.py").write_text("a")
        (origin / "deploy" / "Caddyfile").write_text("v1")
        (origin / "deploy" / "crontab").write_text("v1")
        _git(origin, "add", ".")
        _git(origin, "commit", "-q", "-m", "one")
        self.old = _git(origin, "rev-parse", "HEAD")
        if new_migration:
            (origin / "migrations" / "versions" / "b.py").write_text("b")
        if new_caddyfile:
            (origin / "deploy" / "Caddyfile").write_text("v2")
        (origin / "code.txt").write_text("new")
        _git(origin, "add", ".")
        _git(origin, "commit", "-q", "-m", "two")
        self.new = _git(origin, "rev-parse", "HEAD")
        self.work = tmp_path / "work"
        _git(tmp_path, "clone", "-q", str(origin), str(self.work))
        _git(self.work, "reset", "-q", "--hard", self.old)
        (self.work / ".env").write_text("DOMAIN=example.com\nSECRET=keep\n")
        (self.work / "data").mkdir()
        (self.work / "data" / "x.csv").write_text("keep")
        self.state = tmp_path / "state"
        self.state.mkdir()
        (self.state / "current").write_text(f"sha-{self.old[:12]} {self.old}\n")
        (self.state / "history").write_text(f"sha-{self.old[:12]} {self.old}\n")
        self.log = tmp_path / "calls.log"
        tools = tmp_path / "bin"
        tools.mkdir()
        (tools / "docker").write_text(
            "#!/usr/bin/env bash\n"
            'echo "$CINEMATE_TAG docker $*" >> "$FAKE_LOG"\n'
            'case "$*" in\n'
            '  *" pull"*) [ -n "${FAKE_PULL_FAIL:-}" ] && exit 1;;\n'
            '  *"exec -T scheduler"*) [ -n "${FAKE_BACKUP_FAIL:-}" ] && exit 1;;\n'
            '  *" ps -q api"*) echo apiid;;\n'
            '  "inspect "*) echo healthy;;\n'
            "esac\nexit 0\n"
        )
        (tools / "curl").write_text(
            "#!/usr/bin/env bash\n"
            'echo "$CINEMATE_TAG curl $*" >> "$FAKE_LOG"\n'
            '[ "$CINEMATE_TAG" = "${FAKE_BAD_TAG:-none}" ] && exit 22\nexit 0\n'
        )
        for tool in tools.iterdir():
            tool.chmod(0o755)
        self.env = {
            **os.environ,
            "PATH": f"{tools}:{os.environ['PATH']}",
            "DEPLOY_DIR": str(self.work),
            "STATE_DIR": str(self.state),
            "HEALTH_TIMEOUT": "0",
            "HEALTH_INTERVAL": "0",
            "FAKE_LOG": str(self.log),
        }

    def run(self, tag: str | None = None, **extra: str):
        env = {**self.env, **extra}
        args = [] if tag is None else [tag]
        return subprocess.run(
            ["bash", str(DEPLOY_SH), *args], env=env, capture_output=True, text=True
        )

    def calls(self) -> list[str]:
        return self.log.read_text().splitlines() if self.log.exists() else []

    @property
    def new_tag(self) -> str:
        return f"sha-{self.new[:12]}"

    @property
    def old_tag(self) -> str:
        return f"sha-{self.old[:12]}"

    def head(self) -> str:
        return _git(self.work, "rev-parse", "HEAD")


@pytest.fixture
def deploy_env(tmp_path):
    if shutil.which("bash") is None or shutil.which("git") is None:
        pytest.skip("bash or git is not installed")
    return lambda **kw: DeployEnv(tmp_path, **kw)


def test_deploy_success_updates_checkout_and_state(deploy_env):
    env = deploy_env(new_migration=False)
    result = env.run(env.new_tag)
    assert result.returncode == 0, result.stderr
    assert env.head() == env.new
    assert (env.work / ".env").read_text().endswith("SECRET=keep\n")
    assert (env.work / "data" / "x.csv").read_text() == "keep"
    assert (env.state / "current").read_text().split()[0] == env.new_tag
    assert f"{env.new_tag} docker compose" in " ".join(env.calls())
    assert any(" up -d" in c for c in env.calls())
    assert not any("migrate" in c or "backup.sh" in c for c in env.calls())
    assert "OK" in result.stdout


def test_deploy_takes_the_tag_from_the_forced_ssh_command(deploy_env):
    env = deploy_env(new_migration=False)
    result = env.run(None, SSH_ORIGINAL_COMMAND=env.new_tag)
    assert result.returncode == 0, result.stderr
    assert env.head() == env.new


@pytest.mark.parametrize(
    "tag", ["latest", "sha-xyz", "sha-0123456789abc", "main; rm -rf /", "SHA-0123456789ab", ""]
)
def test_deploy_rejects_invalid_tags(deploy_env, tag):
    env = deploy_env(new_migration=False)
    result = env.run(tag)
    assert result.returncode != 0
    assert "invalid tag" in result.stderr
    assert env.calls() == []
    assert env.head() == env.old


def test_deploy_rejects_commit_outside_main(deploy_env, tmp_path):
    env = deploy_env(new_migration=False)
    _git(env.work, "checkout", "-q", "-b", "side")
    (env.work / "side.txt").write_text("x")
    _git(env.work, "add", ".")
    _git(env.work, "commit", "-q", "-m", "side")
    side = _git(env.work, "rev-parse", "HEAD")
    result = env.run(f"sha-{side[:12]}")
    assert result.returncode != 0
    assert "not in origin/main" in result.stderr
    assert env.calls() == []


def test_deploy_rejects_unknown_commit(deploy_env):
    env = deploy_env(new_migration=False)
    result = env.run("sha-0123456789ab")
    assert result.returncode != 0
    assert "unknown" in result.stderr
    assert env.calls() == []


def test_failed_health_check_rolls_back(deploy_env):
    env = deploy_env(new_migration=False)
    result = env.run(env.new_tag, FAKE_BAD_TAG=env.new_tag)
    assert result.returncode != 0
    assert f"rolling back to {env.old_tag}" in result.stderr
    assert "site is healthy" in result.stderr
    assert env.head() == env.old
    assert (env.state / "current").read_text().split()[0] == env.old_tag
    ups = [c for c in env.calls() if " up -d" in c]
    assert ups[0].startswith(env.new_tag) and ups[-1].startswith(env.old_tag)


def test_failed_health_check_without_previous_tag_fails_loudly(deploy_env):
    env = deploy_env(new_migration=False)
    (env.state / "current").unlink()
    result = env.run(env.new_tag, FAKE_BAD_TAG=env.new_tag)
    assert result.returncode != 0
    assert "cannot roll back" in result.stderr


def test_new_migrations_are_backed_up_before_migrate(deploy_env):
    env = deploy_env(new_migration=True)
    result = env.run(env.new_tag)
    assert result.returncode == 0, result.stderr
    calls = env.calls()
    backup = next(i for i, c in enumerate(calls) if "backup.sh" in c)
    migrate = next(i for i, c in enumerate(calls) if "migrate" in c)
    up = next(i for i, c in enumerate(calls) if " up -d" in c)
    assert backup < migrate < up


def test_failed_backup_stops_before_migrate(deploy_env):
    env = deploy_env(new_migration=True)
    result = env.run(env.new_tag, FAKE_BACKUP_FAIL="1")
    assert result.returncode != 0
    assert "backup failed" in result.stderr
    assert not any("migrate" in c or " up -d" in c for c in env.calls())
    assert env.head() == env.old


def test_failed_pull_leaves_the_site_alone(deploy_env):
    env = deploy_env(new_migration=True)
    result = env.run(env.new_tag, FAKE_PULL_FAIL="1")
    assert result.returncode != 0
    assert "pull failed" in result.stderr
    assert not any("migrate" in c or " up -d" in c or "backup.sh" in c for c in env.calls())
    assert env.head() == env.old
    assert (env.state / "current").read_text().split()[0] == env.old_tag


def test_changed_caddyfile_recreates_caddy(deploy_env):
    env = deploy_env(new_migration=False, new_caddyfile=True)
    result = env.run(env.new_tag)
    assert result.returncode == 0, result.stderr
    assert any("up -d --force-recreate --no-deps caddy" in c for c in env.calls())
    assert not any("restart scheduler" in c for c in env.calls())


def test_deploy_refuses_a_second_concurrent_run(deploy_env):
    if shutil.which("flock") is None:
        pytest.skip("flock is not installed")
    env = deploy_env(new_migration=False)
    holder = subprocess.Popen(
        ["flock", "-n", str(env.state / "deploy.lock"), "sleep", "5"],
    )
    try:
        for _ in range(100):
            if subprocess.run(["flock", "-n", str(env.state / "deploy.lock"), "true"]).returncode:
                break
            time.sleep(0.05)
        result = env.run(env.new_tag)
        assert result.returncode != 0
        assert "another deploy is running" in result.stderr
    finally:
        holder.kill()


def test_main_tag_is_recorded_as_immutable_sha(deploy_env):
    env = deploy_env(new_migration=False)
    result = env.run("main")
    assert result.returncode == 0, result.stderr
    assert (env.state / "current").read_text().split()[0] == env.new_tag


def test_prune_keeps_three_distinct_versions(deploy_env):
    env = deploy_env(new_migration=False)
    (env.state / "history").write_text(
        "sha-aaaaaaaaaaaa x\nsha-bbbbbbbbbbbb x\nsha-cccccccccccc x\n"
    )
    docker = env.tmp / "bin" / "docker"
    docker.write_text(
        docker.read_text().replace(
            "case",
            'case "$*" in *"image ls"*) printf "sha-aaaaaaaaaaaa\\nsha-bbbbbbbbbbbb\\n'
            'sha-cccccccccccc\\nsha-dddddddddddd\\nmain\\n";; esac\ncase',
            1,
        )
    )
    # a repeated redeploy of the same tag must not push a needed version out of the kept three
    (env.state / "history").write_text(
        "sha-aaaaaaaaaaaa x\nsha-bbbbbbbbbbbb x\nsha-cccccccccccc x\nsha-cccccccccccc x\n"
    )
    result = env.run(env.new_tag)
    assert result.returncode == 0, result.stderr
    removed = [c.split(" docker ", 1)[1] for c in env.calls() if "image rm" in c]
    assert any("sha-aaaaaaaaaaaa" in c for c in removed)
    assert not any(
        t in c for c in removed for t in (env.new_tag, "sha-cccccccccccc", "sha-bbbbbbbbbbbb")
    )
    assert not any(":main" in c for c in removed)
