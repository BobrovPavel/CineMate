import json
import os
import re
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
    """``(schedule, command)`` for every command of every line; ``a; b`` gives two commands."""
    jobs = []
    for line in CRONTAB.read_text().splitlines():
        if line.strip() and not line.startswith("#"):
            fields = line.split(None, 5)
            lexer = shlex.shlex(fields[5], posix=True, punctuation_chars=";")
            lexer.whitespace_split = True
            command: list[str] = []
            for token in [*lexer, ";"]:
                if token == ";":
                    jobs.append((" ".join(fields[:5]), command))
                    command = []
                else:
                    command.append(token)
    return jobs


def test_crontab_line_with_semicolon_is_split_into_commands():
    lines = [
        (when, cmd[3:])
        for when, cmd in _jobs()
        if cmd[3:5] in (["cinemate", "import-imdb-ratings"], ["cinemate", "sync-kinopoisk-ratings"])
    ]
    assert ("0 5 * * 0", ["cinemate", "import-imdb-ratings"]) in lines
    assert ("0 5 * * 0", ["cinemate", "sync-kinopoisk-ratings"]) in lines


def test_crontab_schedule():
    schedule = {tuple(cmd[3:]): when for when, cmd in _jobs()}
    assert schedule[("bash", "/app/deploy/backup.sh")] == "0 2 * * *"
    assert schedule[("cinemate", "sync-catalog", "--changes", "--workers", "8", "--rps", "30")] == (
        "0 3 * * *"
    )
    assert schedule[("cinemate", "enrich-movies", "--workers", "8", "--rps", "30")] == "0 4 * * 0"
    extended = ("cinemate", "enrich-movies", "--extended", "--workers", "8", "--rps", "30")
    assert schedule[extended] == "0 4 * * 1-6"
    names = ("cinemate", "fill-russian-names", "--workers", "8", "--rps", "30")
    assert schedule[names] == "0 4 * * 1-6"
    assert schedule[("cinemate", "import-imdb-ratings")] == "0 5 * * 0"
    assert schedule[("cinemate", "sync-kinopoisk-ratings")] == "0 5 * * 0"
    assert schedule[("cinemate", "sync-kinopoisk-ratings", "--resume-only")] == "0 6 * * 1-6"
    watch = ("cinemate", "sync-watch-providers", "--workers", "8", "--rps", "30")
    assert schedule[watch] == "0 1 * * *"
    find = ("cinemate", "kinopoisk-review", "find-missing", "--rps", "30")
    assert schedule[find] == "0 9 * * 0"  # after the Sunday Kinopoisk run
    assert len(schedule) == 10


def test_kinopoisk_runs_after_imdb_in_one_line_and_share_one_lock():
    text = CRONTAB.read_text()
    sunday = next(line for line in text.splitlines() if line.startswith("0 5 * * 0"))
    assert sunday.index("import-imdb-ratings") < sunday.index("sync-kinopoisk-ratings")
    assert "; flock -n /tmp/kinopoisk-ratings.lock cinemate sync-kinopoisk-ratings" in sunday
    locks = {c[2] for _w, c in _jobs() if "sync-kinopoisk-ratings" in c}
    assert locks == {"/tmp/kinopoisk-ratings.lock"}
    find = next(c for _w, c in _jobs() if "find-missing" in c)
    assert find[2] == "/tmp/kinopoisk-ratings.lock"  # never together with the sync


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
    cinemate.write_text(
        '#!/usr/bin/env bash\necho "rotate $*"\n'
        '[ "$1" = upload-backup ] && { [ -n "${FAKE_UPLOAD_FAIL:-}" ] && exit 1; '
        'cp "$3" "$(dirname "$3")/uploaded.copy"; }\nexit 0\n'
    )
    age = directory / "age"
    age.write_text(
        '#!/usr/bin/env bash\nwhile [ $# -gt 0 ]; do case "$1" in -o) out="$2";; -r) rcpt="$2";; '
        'esac; shift; done\n[ -n "${FAKE_AGE_FAIL:-}" ] && exit 1\n'
        'printf "age:%s" "$rcpt" > "$out"\n'
    )
    for tool in (pg_dump, pg_restore, cinemate, age):
        tool.chmod(0o755)


OFFSITE_ENV = {
    "BACKUP_S3_ENDPOINT": "https://x.r2.cloudflarestorage.com",
    "BACKUP_S3_BUCKET": "cinemate-backups",
    "BACKUP_S3_ACCESS_KEY_ID": "id",
    "BACKUP_S3_SECRET_ACCESS_KEY": "secret",
    "BACKUP_AGE_RECIPIENT": "age1pub",
}


def _run_backup(tmp_path, dump="PGDMP", restore_ok=True, extra_env=None):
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
        **{name: "" for name in OFFSITE_ENV},
        **(extra_env or {}),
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


def test_backup_without_offsite_settings_skips_upload(tmp_path):
    result, backups = _run_backup(tmp_path)
    assert result.returncode == 0, result.stderr
    assert "offsite upload skipped" in result.stdout
    assert "upload-backup" not in result.stdout
    assert not (backups / "uploaded.copy").exists()


def test_backup_uploads_encrypted_dump_after_check(tmp_path):
    result, backups = _run_backup(tmp_path, extra_env=OFFSITE_ENV)
    assert result.returncode == 0, result.stderr
    assert "offsite upload OK" in result.stdout
    assert (backups / "uploaded.copy").read_text() == "age:age1pub"  # encrypted, not PGDMP
    assert not list(backups.glob("*.age*"))
    assert len(list(backups.glob("cinemate-*.dump"))) == 1
    assert result.stdout.index("backup OK") < result.stdout.index("upload-backup --file")


@pytest.mark.parametrize("bad", [{"dump": ""}, {"restore_ok": False}])
def test_backup_does_not_upload_unchecked_dump(tmp_path, bad):
    result, backups = _run_backup(tmp_path, extra_env=OFFSITE_ENV, **bad)
    assert result.returncode != 0
    assert "upload-backup" not in result.stdout
    assert not (backups / "uploaded.copy").exists()


def test_backup_upload_failure_keeps_local_dump_and_fails(tmp_path):
    result, backups = _run_backup(tmp_path, extra_env={**OFFSITE_ENV, "FAKE_UPLOAD_FAIL": "1"})
    assert result.returncode != 0
    assert "offsite upload FAILED" in result.stderr
    dumps = list(backups.glob("cinemate-*.dump"))
    assert len(dumps) == 1 and dumps[0].read_text() == "PGDMP"
    assert not list(backups.glob("*.age*"))


def test_backup_without_public_key_does_not_upload(tmp_path):
    env = {**OFFSITE_ENV, "BACKUP_AGE_RECIPIENT": ""}
    result, backups = _run_backup(tmp_path, extra_env=env)
    assert result.returncode != 0
    assert "BACKUP_AGE_RECIPIENT" in result.stderr
    assert "upload-backup" not in result.stdout
    assert len(list(backups.glob("cinemate-*.dump"))) == 1


def test_backup_encryption_failure_fails_without_upload(tmp_path):
    result, backups = _run_backup(tmp_path, extra_env={**OFFSITE_ENV, "FAKE_AGE_FAIL": "1"})
    assert result.returncode != 0
    assert "upload-backup" not in result.stdout
    assert len(list(backups.glob("cinemate-*.dump"))) == 1


def _prod_compose_config(*args: str, umami: bool = True) -> str:
    env = {
        **{k: v for k, v in os.environ.items() if not k.startswith("UMAMI_")},
        "POSTGRES_PASSWORD": "secret",
        "DOMAIN": "example.com",
        "ACME_EMAIL": "admin@example.com",
    }
    if umami:
        env.update(UMAMI_DB_PASSWORD="umami-db-secret", UMAMI_APP_SECRET="umami-app-secret")
        env.update({k: v for k, v in os.environ.items() if k.startswith("UMAMI_")})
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
            *(["--profile", "analytics"] if umami else []),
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
def test_umami_is_optional_in_compose_config():
    off = json.loads(_prod_compose_config("--format", "json", umami=False))["services"]
    assert "umami" not in off and "umami-db" not in off
    assert not off["caddy"]["environment"]["STATS_ON"]
    on = json.loads(_prod_compose_config("--format", "json"))["services"]
    assert "umami" in on and "umami-db" in on
    assert on["caddy"]["environment"]["STATS_ON"] == "on"


def test_caddy_stats_block_is_imported_only_when_enabled():
    caddyfile = (ROOT / "deploy" / "Caddyfile").read_text()
    assert "stats.{$DOMAIN}" not in caddyfile
    assert "import /etc/caddy/stats-{$STATS_ON}.caddy*" in caddyfile
    assert "stats.{$DOMAIN}" in (ROOT / "deploy" / "Caddyfile.stats").read_text()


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
def test_prod_images_default_to_the_deployed_tag(monkeypatch):
    # manual `$DC ...` commands on the server run without CINEMATE_TAG: they must use the
    # version deploy.sh tagged `deployed`, not a stale `:main`
    for value in (None, ""):
        if value is None:
            monkeypatch.delenv("CINEMATE_TAG", raising=False)
        else:
            monkeypatch.setenv("CINEMATE_TAG", value)
        services = json.loads(_prod_compose_config("--format", "json"))["services"]
        for service in ("api", "app", "scheduler", "frontend"):
            assert services[service]["image"].endswith(":deployed")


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

    def __init__(
        self,
        tmp_path: Path,
        new_migration: bool,
        new_caddyfile: bool = False,
        third_commit: bool = False,
    ):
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
        self.third = ""
        if third_commit:
            (origin / "code.txt").write_text("newest")
            _git(origin, "commit", "-q", "-am", "three")
            self.third = _git(origin, "rev-parse", "HEAD")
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
            '  *" config -q"*) [ -n "${FAKE_CONFIG_FAIL:-}" ] && '
            '{ echo "error while interpolating services.umami.environment.APP_SECRET: gone" >&2; '
            'echo "second line" >&2; exit 1; };;\n'
            '  "manifest inspect "*) case "$*" in *"${FAKE_NO_IMAGE:-none}") exit 1;; esac;;\n'
            '  "tag "*) [ -n "${FAKE_TAG_FAIL:-}" ] && exit 1;;\n'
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

    def run(self, tag: str | None = None, *words: str, **extra: str):
        env = {**self.env, **extra}
        args = [] if tag is None else [tag, *words]
        return subprocess.run(
            ["bash", str(DEPLOY_SH), *args], env=env, capture_output=True, text=True
        )

    def start(self, tag: str, **extra: str) -> subprocess.Popen:
        return subprocess.Popen(
            ["bash", str(DEPLOY_SH), tag],
            env={**self.env, **extra},
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )

    def set_live(self, commit: str) -> None:
        line = f"sha-{commit[:12]} {commit}\n"
        (self.state / "current").write_text(line)
        _git(self.work, "reset", "-q", "--hard", commit)

    def snapshot(self) -> tuple[str, str, str]:
        return (
            self.head(),
            (self.state / "current").read_text(),
            (self.state / "history").read_text(),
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


def test_invalid_compose_config_is_reported_before_pull(deploy_env):
    env = deploy_env(new_migration=True)
    result = env.run(env.new_tag, FAKE_CONFIG_FAIL="1")
    assert result.returncode != 0
    assert "compose config is invalid" in result.stderr
    assert "error while interpolating services.umami.environment.APP_SECRET" in result.stderr
    assert "second line" not in result.stderr
    assert "image pull failed" not in result.stderr
    assert not any(" pull" in c or " up -d" in c for c in env.calls())
    assert env.head() == env.old


def test_analytics_profile_only_with_both_umami_variables(deploy_env, monkeypatch):
    monkeypatch.delenv("UMAMI_DB_PASSWORD", raising=False)
    monkeypatch.delenv("UMAMI_APP_SECRET", raising=False)
    env = deploy_env(new_migration=False)
    assert env.run(env.new_tag).returncode == 0
    assert not any("--profile analytics" in c for c in env.calls())
    (env.work / ".env").write_text("DOMAIN=example.com\nUMAMI_DB_PASSWORD=a\nUMAMI_APP_SECRET=b\n")
    env.set_live(env.old)
    env.log.unlink()
    assert env.run(env.new_tag).returncode == 0
    assert any("--profile analytics" in c and " up -d" in c for c in env.calls())


def test_changed_caddyfile_recreates_caddy(deploy_env):
    env = deploy_env(new_migration=False, new_caddyfile=True)
    result = env.run(env.new_tag)
    assert result.returncode == 0, result.stderr
    assert any("up -d --force-recreate --no-deps caddy" in c for c in env.calls())
    assert not any("restart scheduler" in c for c in env.calls())


class _LockHolder:
    """Holds the deploy lock until release() is called; no sleeps, it polls for a file."""

    def __init__(self, env: DeployEnv):
        self.ready = env.tmp / "holder-ready"
        self.go = env.tmp / "holder-release"
        script = (
            f"touch {shlex.quote(str(self.ready))}; "
            f"while [ ! -e {shlex.quote(str(self.go))} ]; do sleep 0.05; done"
        )
        self.proc = subprocess.Popen(["flock", str(env.state / "deploy.lock"), "sh", "-c", script])
        for _ in range(1200):
            if self.ready.exists():
                break
            time.sleep(0.05)
        assert self.ready.exists()

    def release(self) -> None:
        self.go.touch()
        self.proc.wait(timeout=30)

    def close(self) -> None:
        self.go.touch()
        self.proc.kill()
        self.proc.wait()


@pytest.fixture
def lock_holder():
    holders = []

    def make(env):
        if shutil.which("flock") is None:
            pytest.skip("flock is not installed")
        holders.append(_LockHolder(env))
        return holders[-1]

    yield make
    for holder in holders:
        holder.close()


def test_deploy_gives_up_when_the_lock_is_never_released(deploy_env, lock_holder):
    env = deploy_env(new_migration=False)
    lock_holder(env)
    result = env.run(env.new_tag, DEPLOY_LOCK_WAIT="1")
    assert result.returncode != 0
    assert "waiting for another deploy" in result.stdout
    assert "another deploy is still running" in result.stderr
    assert env.calls() == []
    assert env.head() == env.old


def test_deploy_waits_for_a_running_deploy_then_deploys(deploy_env, lock_holder):
    env = deploy_env(new_migration=False)
    holder = lock_holder(env)
    proc = env.start(env.new_tag)
    assert "waiting for another deploy" in proc.stdout.readline()
    assert env.calls() == []  # still queued behind the lock
    holder.release()
    out, err = proc.communicate(timeout=60)
    assert proc.returncode == 0, err
    assert env.head() == env.new


def test_deploy_that_waited_decides_after_the_first_one_finished(deploy_env, lock_holder):
    env = deploy_env(new_migration=False, third_commit=True)
    holder = lock_holder(env)
    proc = env.start(env.new_tag)
    assert "waiting for another deploy" in proc.stdout.readline()
    env.set_live(env.third)  # the deploy that held the lock put a newer commit live
    holder.release()
    out, err = proc.communicate(timeout=60)
    assert proc.returncode == 0, err
    assert "пропускаю" in out
    assert env.calls() == []
    assert env.head() == env.third


def test_same_commit_is_skipped_and_nothing_is_touched(deploy_env):
    env = deploy_env(new_migration=True)
    before = env.snapshot()
    result = env.run(env.old_tag)
    assert result.returncode == 0, result.stderr
    assert f"уже выложен {env.old_tag} (новее или тот же), пропускаю" in result.stdout
    assert env.calls() == []
    assert env.snapshot() == before


def test_older_commit_is_skipped_and_nothing_is_touched(deploy_env):
    env = deploy_env(new_migration=True)
    env.set_live(env.new)
    before = env.snapshot()
    result = env.run(env.old_tag)
    assert result.returncode == 0, result.stderr
    assert f"уже выложен {env.new_tag} (новее или тот же), пропускаю" in result.stdout
    assert env.calls() == []
    assert env.snapshot() == before


def test_newer_commit_is_deployed(deploy_env):
    env = deploy_env(new_migration=False)
    result = env.run(env.new_tag)
    assert result.returncode == 0, result.stderr
    assert "пропускаю" not in result.stdout
    assert env.head() == env.new
    assert any(" up -d" in c for c in env.calls())


def test_older_commit_with_force_is_deployed(deploy_env):
    env = deploy_env(new_migration=False)
    env.set_live(env.new)
    result = env.run(env.old_tag, "force")
    assert result.returncode == 0, result.stderr
    assert env.head() == env.old
    assert (env.state / "current").read_text().split()[0] == env.old_tag
    assert any(" up -d" in c for c in env.calls())


def test_same_commit_with_force_is_redeployed(deploy_env):
    env = deploy_env(new_migration=False)
    result = env.run(env.old_tag, "force")
    assert result.returncode == 0, result.stderr
    assert any(" up -d" in c for c in env.calls())


def test_ssh_command_accepts_a_tag_with_optional_force(deploy_env):
    env = deploy_env(new_migration=False)
    env.set_live(env.new)
    result = env.run(None, SSH_ORIGINAL_COMMAND=f"{env.old_tag} force")
    assert result.returncode == 0, result.stderr
    assert env.head() == env.old
    result = env.run(None, SSH_ORIGINAL_COMMAND=env.old_tag)  # no force: already live, skip
    assert result.returncode == 0, result.stderr
    assert "пропускаю" in result.stdout


@pytest.mark.parametrize(
    "command",
    [
        "{tag} forced",
        "{tag} FORCE",
        "{tag} force extra",
        "{tag} force force",
        "{tag}  force",
        "{tag} --force",
        "{tag} ",
        " {tag}",
        "{tag} force; id",
        "{tag}\nforce",
        "force {tag}",
        "force",
    ],
)
def test_ssh_command_rejects_anything_but_tag_and_force(deploy_env, command):
    env = deploy_env(new_migration=False)
    env.set_live(env.new)
    before = env.snapshot()
    result = env.run(None, SSH_ORIGINAL_COMMAND=command.format(tag=env.old_tag))
    assert result.returncode != 0
    assert "invalid" in result.stderr
    assert env.calls() == []
    assert env.snapshot() == before


@pytest.mark.parametrize("words", [["forced"], ["force", "x"], ["x"], [""]])
def test_arguments_reject_anything_but_force(deploy_env, words):
    env = deploy_env(new_migration=False)
    env.set_live(env.new)
    result = env.run(env.old_tag, *words)
    assert result.returncode != 0
    assert "invalid" in result.stderr
    assert env.calls() == []
    assert env.head() == env.new


def test_deploy_of_2026_12_14_keeps_the_newest_commit_live(deploy_env):
    # The newest commit is deployed first, then older ones finish CI and arrive.
    env = deploy_env(new_migration=True, third_commit=True)
    third_tag = f"sha-{env.third[:12]}"
    assert env.run(third_tag).returncode == 0
    assert env.head() == env.third
    calls_after_newest = env.calls()
    for tag in (env.new_tag, env.old_tag, env.new_tag):
        result = env.run(tag)
        assert result.returncode == 0, result.stderr
        assert "пропускаю" in result.stdout
    assert env.head() == env.third
    assert (env.state / "current").read_text().split()[0] == third_tag
    assert env.calls() == calls_after_newest  # no pull, backup, migrate or restart
    assert len((env.state / "history").read_text().splitlines()) == 2


def test_any_arrival_order_ends_on_the_newest_commit(deploy_env):
    env = deploy_env(new_migration=False, third_commit=True)
    third_tag = f"sha-{env.third[:12]}"
    for tag in (env.new_tag, third_tag, env.old_tag, env.new_tag):
        assert env.run(tag).returncode == 0
    assert env.head() == env.third
    assert (env.state / "current").read_text().split()[0] == third_tag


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


def _service_block(path: Path, name: str) -> str:
    text = path.read_text()
    start = text.index(f"\n  {name}:\n")
    rest = text[start + 1 :]
    following = re.search(r"^  \S", rest[len(name) + 4 :], re.MULTILINE)
    return rest[: len(name) + 4 + following.start()] if following else rest


@pytest.mark.parametrize(
    ("compose", "service"),
    [("docker-compose.prod.yml", "scheduler"), ("docker-compose.yml", "app")],
)
def test_kinopoisk_variables_reach_the_service(compose, service):
    block = _service_block(ROOT / compose, service)
    assert "KINOPOISK_SYNC: ${KINOPOISK_SYNC:-}" in block
    assert "KINOPOISK_DELAY: ${KINOPOISK_DELAY:-}" in block


def test_env_example_lists_the_kinopoisk_variables():
    names = {
        line.split("=")[0]
        for line in (ROOT / ".env.example").read_text().splitlines()
        if "=" in line
    }
    assert {"KINOPOISK_SYNC", "KINOPOISK_DELAY"} <= names


def _tag_calls(env) -> list[str]:
    return [c.split(" docker ", 1)[1] for c in env.calls() if " docker tag " in c]


def _deployed_targets(env, tag: str) -> None:
    expected = [
        f"tag ghcr.io/bobrovpavel/{image}:{tag} ghcr.io/bobrovpavel/{image}:deployed"
        for image in ("cinemate-app", "cinemate-scheduler", "cinemate-frontend")
    ]
    assert _tag_calls(env) == expected


def test_successful_deploy_tags_the_new_version_as_deployed(deploy_env):
    env = deploy_env(new_migration=False)
    result = env.run(env.new_tag)
    assert result.returncode == 0, result.stderr
    _deployed_targets(env, env.new_tag)


def test_main_deploy_tags_the_immutable_sha_as_deployed(deploy_env):
    env = deploy_env(new_migration=False)
    assert env.run("main").returncode == 0
    _deployed_targets(env, env.new_tag)


def test_rollback_tags_the_previous_version_as_deployed(deploy_env):
    env = deploy_env(new_migration=False)
    result = env.run(env.new_tag, FAKE_BAD_TAG=env.new_tag)
    assert result.returncode != 0
    _deployed_targets(env, env.old_tag)


def test_failed_pull_does_not_move_the_deployed_tag(deploy_env):
    env = deploy_env(new_migration=False)
    assert env.run(env.new_tag, FAKE_PULL_FAIL="1").returncode != 0
    assert _tag_calls(env) == []


@pytest.mark.parametrize("which", ["same", "older"])
def test_skipped_deploy_leaves_the_deployed_tag_alone(deploy_env, which):
    env = deploy_env(new_migration=False)
    if which == "older":
        env.set_live(env.new)
    result = env.run(env.new_tag if which == "older" else env.old_tag)
    assert result.returncode == 0, result.stderr
    assert env.calls() == []


def test_prune_never_removes_the_deployed_tag(deploy_env):
    env = deploy_env(new_migration=False)
    (env.state / "history").write_text("sha-aaaaaaaaaaaa x\n")
    docker = env.tmp / "bin" / "docker"
    docker.write_text(
        docker.read_text().replace(
            "case",
            'case "$*" in *"image ls"*) printf "sha-aaaaaaaaaaaa\\nsha-dddddddddddd\\n'
            'deployed\\nmain\\n";; esac\ncase',
            1,
        )
    )
    assert env.run(env.new_tag).returncode == 0
    removed = [c.split(" docker ", 1)[1] for c in env.calls() if "image rm" in c]
    assert sorted({c.rsplit(":", 1)[1] for c in removed}) == ["sha-dddddddddddd"]


def test_deploy_warns_when_env_pins_cinemate_tag(deploy_env):
    env = deploy_env(new_migration=False)
    with (env.work / ".env").open("a") as f:
        f.write("CINEMATE_TAG=sha-0123456789ab\n")
    result = env.run(env.new_tag)
    assert result.returncode == 0, result.stderr
    assert "CINEMATE_TAG в .env закрепляет ручные команды на sha-…; уберите строку" in (
        result.stdout
    )


def test_deploy_does_not_warn_without_cinemate_tag_in_env(deploy_env):
    env = deploy_env(new_migration=False)
    result = env.run(env.new_tag)
    assert "закрепляет" not in result.stdout + result.stderr


@pytest.mark.skipif(shutil.which("docker") is None, reason="docker is not installed")
def test_umami_services_are_configured_for_the_caddy_paths(monkeypatch):
    monkeypatch.setenv("UMAMI_DB_PASSWORD", "dbpass")
    monkeypatch.setenv("UMAMI_APP_SECRET", "appsecret")
    monkeypatch.setenv("UMAMI_WEBSITE_ID", "site-id")
    services = json.loads(_prod_compose_config("--format", "json"))["services"]
    umami = services["umami"]
    env = umami["environment"]
    assert umami["image"].startswith("ghcr.io/umami-software/umami:postgresql")
    assert env["APP_SECRET"] == "appsecret"
    assert env["DATABASE_URL"] == "postgresql://umami:dbpass@umami-db:5432/umami"
    assert services["umami-db"]["environment"]["POSTGRES_PASSWORD"] == "dbpass"
    assert services["frontend"]["environment"]["UMAMI_WEBSITE_ID"] == "site-id"
    caddyfile = (ROOT / "deploy" / "Caddyfile").read_text()
    assert f"/{env['TRACKER_SCRIPT_NAME']}" in caddyfile
    assert env["COLLECT_API_ENDPOINT"] in caddyfile
    assert "stats.{$DOMAIN}" in (ROOT / "deploy" / "Caddyfile.stats").read_text()
    analytics = (ROOT / "frontend" / "src" / "lib" / "analytics.ts").read_text()
    assert f'"/{env["TRACKER_SCRIPT_NAME"]}"' in analytics


@pytest.mark.skipif(shutil.which("docker") is None, reason="docker is not installed")
def test_prod_compose_config_is_valid_without_umami_variables():
    # plain `config` (no profiles, no UMAMI_*) must pass: Umami is optional
    _prod_compose_config(umami=False)


def test_umami_variables_are_in_env_example():
    text = (ROOT / ".env.example").read_text()
    for name in ("UMAMI_DB_PASSWORD", "UMAMI_APP_SECRET", "UMAMI_WEBSITE_ID"):
        assert re.search(rf"^{name}=$", text, re.M)


def test_caddy_sends_umami_paths_to_umami_before_the_frontend():
    text = (ROOT / "deploy" / "Caddyfile").read_text()
    matcher = re.search(r"@umami path ([^\n]+)", text)
    assert matcher and set(matcher.group(1).split()) == {"/cm-a.js", "/cm-e"}
    assert text.index("handle @umami") < text.index("reverse_proxy frontend:3000")
    assert "reverse_proxy umami:3000" in text.split("handle @umami", 1)[1].split("}", 1)[0]
    # the panel has its own host, in a block that is imported only when Umami is on
    assert re.search(
        r"^stats\.\{\$DOMAIN\} \{", (ROOT / "deploy" / "Caddyfile.stats").read_text(), re.M
    )


def test_scheduler_installs_pinned_age_from_release_not_apt():
    # Debian's apt age (1.1.x) cannot encrypt to post-quantum keys (age1pq1...).
    dockerfile = (ROOT / "Dockerfile").read_text()
    assert "postgresql-client-16 age" not in dockerfile
    assert "ARG AGE_VERSION=v1.4" in dockerfile
    for arch in ("AMD64", "ARM64"):
        assert re.search(rf"ARG AGE_SHA256_{arch}=[0-9a-f]{{64}}\n", dockerfile)
    assert "sha256sum -c" in dockerfile
    assert 'age-keygen" -pq' in dockerfile  # build-time round trip with a post-quantum key


@pytest.mark.skipif(
    shutil.which("age") is None or shutil.which("age-keygen") is None, reason="age is not installed"
)
def test_age_round_trip_with_post_quantum_key(tmp_path):
    key = tmp_path / "pq.key"
    keygen = subprocess.run(["age-keygen", "-pq", "-o", str(key)], capture_output=True, text=True)
    if keygen.returncode != 0:
        pytest.skip("age-keygen has no -pq (age < 1.3)")
    recipient = subprocess.run(
        ["age-keygen", "-y", str(key)], capture_output=True, text=True, check=True
    ).stdout.strip()
    assert recipient.startswith("age1pq1")
    assert "AGE-SECRET-KEY-PQ-1" in key.read_text()
    plain = tmp_path / "x.dump"
    plain.write_bytes(b"PGDMP-test")
    enc = tmp_path / "x.dump.age"
    subprocess.run(["age", "-r", recipient, "-o", str(enc), str(plain)], check=True)
    out = tmp_path / "back.dump"
    subprocess.run(["age", "-d", "-i", str(key), "-o", str(out), str(enc)], check=True)
    assert out.read_bytes() == b"PGDMP-test"


def test_extended_enrich_shares_the_lock_of_the_sunday_enrich():
    locks = {c[2] for _w, c in _jobs() if "enrich-movies" in c}
    assert locks == {"/tmp/enrich-movies.lock"}


@pytest.mark.skipif(shutil.which("docker") is None, reason="docker is not installed")
def test_public_set_limits_reach_api_and_scheduler():
    services = json.loads(_prod_compose_config("--format", "json"))["services"]
    for name in ("api", "scheduler"):
        assert "PUBLIC_MOVIES_LIMIT" in services[name]["environment"]
        assert "PUBLIC_SERIES_LIMIT" in services[name]["environment"]


def test_main_deploy_pulls_and_runs_the_sha_tag_and_deployed_matches(deploy_env):
    env = deploy_env(new_migration=False)
    result = env.run("main")
    assert result.returncode == 0, result.stderr
    calls = env.calls()
    assert not any(c.startswith("main ") for c in calls)
    assert any(c.startswith(f"{env.new_tag} docker compose") and " pull" in c for c in calls)
    assert any(c.startswith(f"{env.new_tag} docker compose") and " up -d" in c for c in calls)
    assert _tag_calls(env)
    _deployed_targets(env, env.new_tag)


@pytest.mark.parametrize("tag", ["main", "sha"])
def test_missing_image_stops_before_any_change(deploy_env, tag):
    env = deploy_env(new_migration=True)
    before = env.snapshot()
    result = env.run(env.new_tag if tag == "sha" else "main", FAKE_NO_IMAGE=env.new_tag)
    assert result.returncode != 0
    assert f"образ {env.new_tag} ещё не собран" in result.stderr
    assert "дождитесь CI" in result.stderr
    assert env.snapshot() == before
    assert all(c.split()[:3] == ["docker", "manifest", "inspect"] for c in env.calls())
    assert _tag_calls(env) == []


def test_failed_docker_tag_fails_with_a_hint(deploy_env):
    env = deploy_env(new_migration=False)
    result = env.run(env.new_tag, FAKE_TAG_FAIL="1")
    assert result.returncode != 0
    assert "could not tag" in result.stderr
    assert "docker tag" in result.stderr and ":deployed" in result.stderr
    assert (env.state / "current").read_text().split()[0] == env.new_tag  # what is really live


def test_failed_docker_tag_during_rollback_still_checks_health_and_fails(deploy_env):
    env = deploy_env(new_migration=False)
    result = env.run(env.new_tag, FAKE_BAD_TAG=env.new_tag, FAKE_TAG_FAIL="1")
    assert result.returncode != 0
    assert "rollback could not move the deployed tag" in result.stderr
    assert "site is healthy" in result.stderr
    assert env.head() == env.old
