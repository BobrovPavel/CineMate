import subprocess
import sys

import pytest

import cinemate
from cinemate.cli import main


def test_version_flag_prints_version(capsys):
    with pytest.raises(SystemExit) as exc:
        main(["--version"])
    assert exc.value.code == 0
    assert capsys.readouterr().out.strip() == f"cinemate {cinemate.__version__}"


def test_no_args_succeeds():
    assert main([]) == 0


def test_module_entrypoint():
    result = subprocess.run(
        [sys.executable, "-m", "cinemate", "--version"],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert result.returncode == 0
    assert cinemate.__version__ in result.stdout


def _result():
    from cinemate.evaluation.runner import EvaluationResult, MethodMetrics

    return EvaluationResult(
        cf=MethodMetrics(0.1234, 0.2, 0.3, 0.05, 0.9),
        baselines={
            "popular": MethodMetrics(0.05, 0.1, 0.01, 0.4),
            "popular_likes": MethodMetrics(0.06, 0.1, 0.02, 0.5),
            "popular_share_20": MethodMetrics(0.07, 0.1, 0.03, 0.6),
            "popular_share_50": MethodMetrics(0.08, 0.1, 0.04, 0.7),
        },
        n_users=42,
    )


def test_format_table_rows_and_values():
    from cinemate.cli import format_table

    lines = format_table(_result()).splitlines()
    assert "precision@10" in lines[0] and "mean popularity" in lines[0]
    assert "hit_rate@10" in lines[0]
    headers = lines[0].split()
    assert headers.index("hit_rate@10") == headers.index("recall@10") + 1
    assert lines[1].split() == [
        "collaborative", "0.1234", "0.2000", "0.9000", "0.3000", "0.0500",
        "0.0000", "0.0000", "(n=0)", "0.00",
    ]  # fmt: skip
    assert lines[2].split()[:6] == ["popular", "0.0500", "0.1000", "0.0000", "0.0100", "0.4000"]
    assert [line.split()[0] for line in lines[3:6]] == [
        "popular_likes",
        "popular_share_20",
        "popular_share_50",
    ]
    assert lines[-2:] == ["users evaluated: 42", "seeds: 0"]


def test_format_table_uses_top_n_in_headers():
    from cinemate.cli import format_table

    assert "precision@5" in format_table(_result(), top_n=5)
    assert "hit_rate@5" in format_table(_result(), top_n=5)


def test_evaluate_command_offline(monkeypatch, tmp_path, capsys):
    import cinemate.cli as cli
    from cinemate.movielens import Rating

    calls = {}

    def fake_ensure(dest, name="ml-latest-small"):
        calls["dest"] = dest
        return tmp_path

    ratings = [Rating(u, m, 5.0 if (u + m) % 2 else 1.0) for u in range(1, 21) for m in range(10)]
    monkeypatch.setattr(cli, "ensure_movielens", fake_ensure)
    monkeypatch.setattr(cli, "parse_ratings", lambda path: iter(ratings))

    code = main(
        [
            "evaluate",
            "--data-dir",
            str(tmp_path),
            "--k",
            "5",
            "--lambda",
            "1",
            "--min-overlap",
            "1",
            "--top-n",
            "3",
            "--seed",
            "1",
        ]
    )
    out = capsys.readouterr().out
    assert code == 0
    assert calls["dest"] == tmp_path
    assert "collaborative" in out and "popular" in out
    assert "users evaluated:" in out


def test_evaluate_defaults_come_from_recommender_settings():
    from cinemate.cli import build_parser
    from cinemate.config import RecommenderSettings

    args = build_parser().parse_args(["evaluate"])
    settings = RecommenderSettings()
    assert (args.k, args.lam, args.min_overlap, args.pop_penalty) == (
        settings.k,
        settings.lam,
        settings.min_overlap,
        settings.pop_penalty,
    )
    assert (args.k, args.pop_penalty) == (150, 0.75)


def test_evaluate_help_lists_arguments(capsys):
    with pytest.raises(SystemExit) as exc:
        main(["evaluate", "--help"])
    assert exc.value.code == 0
    out = capsys.readouterr().out
    for flag in ("--data-dir", "--k", "--lambda", "--min-overlap", "--top-n", "--seed"):
        assert flag in out


def test_resolve_database_url_priority(monkeypatch):
    from cinemate.cli import DEFAULT_DATABASE_URL, resolve_database_url

    monkeypatch.delenv("DATABASE_URL", raising=False)
    assert resolve_database_url(None) == DEFAULT_DATABASE_URL
    monkeypatch.setenv("DATABASE_URL", "sqlite:///env.db")
    assert resolve_database_url(None) == "sqlite:///env.db"
    assert resolve_database_url("sqlite:///arg.db") == "sqlite:///arg.db"


def test_metrics_uses_database_url_env(monkeypatch, tmp_path, capsys):
    db = tmp_path / "env.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db}")
    assert main(["metrics"]) == 0
    assert db.exists()
    assert "good session rate" in capsys.readouterr().out


def test_metrics_argument_beats_env(monkeypatch, tmp_path):
    env_db, arg_db = tmp_path / "env.db", tmp_path / "arg.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{env_db}")
    assert main(["metrics", "--database-url", f"sqlite:///{arg_db}"]) == 0
    assert arg_db.exists()
    assert not env_db.exists()


def test_invalid_database_url_does_not_leak_password(monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_URL", "not a url://user:s3cret@host/db")
    assert main(["metrics"]) == 2
    captured = capsys.readouterr()
    assert "s3cret" not in captured.out + captured.err
    assert "invalid database URL" in captured.err


def test_help_mentions_database_url_env(capsys):
    with pytest.raises(SystemExit):
        main(["metrics", "--help"])
    assert "DATABASE_URL" in capsys.readouterr().out


def test_serve_help_lists_arguments(capsys):
    with pytest.raises(SystemExit) as exc:
        main(["serve", "--help"])
    assert exc.value.code == 0
    out = capsys.readouterr().out
    assert "--host" in out and "--port" in out and "--database-url" in out


def test_serve_runs_uvicorn(monkeypatch):
    import uvicorn

    calls = {}
    monkeypatch.setattr(uvicorn, "run", lambda app, **kw: calls.update(app=app, **kw))
    code = main(["serve", "--database-url", "sqlite:///:memory:", "--port", "9000"])
    assert code == 0
    assert calls["host"] == "127.0.0.1" and calls["port"] == 9000
    assert calls["app"].title == "CineMate"


def test_serve_help_describes_cookie_secure(capsys):
    with pytest.raises(SystemExit):
        main(["serve", "--help"])
    out = capsys.readouterr().out
    assert "--cookie-secure" in out and "COOKIE_SECURE" in out


def _capture_serve(monkeypatch):
    import uvicorn

    import cinemate.api.app as app_module

    seen = {}
    monkeypatch.setattr(uvicorn, "run", lambda app, **kw: None)

    def fake_create_app(database_url=None, **kwargs):
        seen.update(kwargs)
        return object()

    monkeypatch.setattr(app_module, "create_app", fake_create_app)
    return seen


def test_serve_passes_cookie_secure_flag(monkeypatch):
    monkeypatch.delenv("COOKIE_SECURE", raising=False)
    seen = _capture_serve(monkeypatch)
    assert main(["serve", "--cookie-secure"]) == 0
    assert seen["cookie_secure"] is True


def test_serve_cookie_secure_default_off(monkeypatch):
    monkeypatch.delenv("COOKIE_SECURE", raising=False)
    seen = _capture_serve(monkeypatch)
    assert main(["serve"]) == 0
    assert seen["cookie_secure"] is False


def test_serve_cookie_secure_from_env(monkeypatch):
    monkeypatch.setenv("COOKIE_SECURE", "on")
    seen = _capture_serve(monkeypatch)
    assert main(["serve"]) == 0
    assert seen["cookie_secure"] is True


def test_serve_invalid_cookie_secure_env(monkeypatch, capsys):
    monkeypatch.setenv("COOKIE_SECURE", "maybe")
    assert main(["serve", "--database-url", "sqlite:///:memory:"]) == 2
    assert "COOKIE_SECURE" in capsys.readouterr().err


def test_serve_invalid_database_url(capsys):
    assert main(["serve", "--database-url", "not a url"]) == 2
    assert "invalid database URL" in capsys.readouterr().err


def test_evaluate_command_pop_penalty(monkeypatch, tmp_path, capsys):
    import cinemate.cli as cli
    from cinemate.movielens import Rating

    ratings = [Rating(u, m, 5.0 if (u + m) % 2 else 1.0) for u in range(1, 21) for m in range(10)]
    monkeypatch.setattr(cli, "ensure_movielens", lambda dest, name="ml-latest-small": tmp_path)
    monkeypatch.setattr(cli, "parse_ratings", lambda path: iter(ratings))
    import cinemate.evaluation.runner as runner

    seen = {}
    real = runner.evaluate

    def spy(*args, **kwargs):
        seen.update(kwargs)
        return real(*args, **kwargs)

    monkeypatch.setattr(runner, "evaluate", spy)
    argv = ["evaluate", "--min-overlap", "1", "--top-n", "3"]
    assert main([*argv, "--pop-penalty", "0.5"]) == 0
    assert seen["pop_penalty"] == 0.5
    capsys.readouterr()
    assert main([*argv, "--pop-penalty", "-1"]) == 2
    assert "pop-penalty" in capsys.readouterr().err


def test_evaluate_command_significance(monkeypatch, tmp_path, capsys):
    import cinemate.cli as cli
    from cinemate.movielens import Rating

    ratings = [Rating(u, m, 5.0 if (u + m) % 2 else 1.0) for u in range(1, 21) for m in range(10)]
    monkeypatch.setattr(cli, "ensure_movielens", lambda dest, name="ml-latest-small": tmp_path)
    monkeypatch.setattr(cli, "parse_ratings", lambda path: iter(ratings))
    import cinemate.evaluation.runner as runner

    seen = {}
    real = runner.evaluate

    def spy(*args, **kwargs):
        seen.update(kwargs)
        return real(*args, **kwargs)

    monkeypatch.setattr(runner, "evaluate", spy)
    argv = ["evaluate", "--min-overlap", "1", "--top-n", "3"]
    assert main(argv) == 0
    assert seen["significance"] == 0
    assert main([*argv, "--significance", "5"]) == 0
    assert seen["significance"] == 5
    capsys.readouterr()
    assert main([*argv, "--significance", "-1"]) == 2
    assert "significance" in capsys.readouterr().err


def _stub_dataset(monkeypatch, tmp_path):
    import cinemate.cli as cli
    from cinemate.movielens import Rating

    ratings = [Rating(u, m, 5.0 if (u + m) % 2 else 1.0) for u in range(1, 21) for m in range(10)]
    monkeypatch.setattr(cli, "ensure_movielens", lambda dest, name="ml-latest-small": tmp_path)
    monkeypatch.setattr(cli, "parse_ratings", lambda path: iter(ratings))
    return cli


def test_evaluate_and_tune_read_rec_env(monkeypatch, tmp_path, capsys):
    cli = _stub_dataset(monkeypatch, tmp_path)
    monkeypatch.setenv("REC_MIN_USER_RATINGS", "7")
    monkeypatch.setenv("REC_FALLBACK_POOL_FACTOR", "1")
    import cinemate.evaluation.runner as runner

    seen = {}
    for owner, name, key in ((runner, "evaluate", "evaluate"), (cli, "tune", "tune")):
        real = getattr(owner, name)

        def spy(*args, _real=real, _key=key, **kwargs):
            seen[_key] = kwargs["settings"]
            return _real(*args, **kwargs)

        monkeypatch.setattr(owner, name, spy)
    assert main(["evaluate", "--min-overlap", "1", "--top-n", "3"]) == 0
    assert main(["tune", "--k", "5", "--lambda", "1", "--min-overlap", "1", "--top-n", "3"]) == 0
    for name in ("evaluate", "tune"):
        assert (seen[name].min_user_ratings, seen[name].fallback_pool_factor) == (7, 1)
    capsys.readouterr()


@pytest.mark.parametrize("command", ["evaluate", "tune"])
def test_evaluate_and_tune_reject_invalid_rec_env(monkeypatch, tmp_path, capsys, command):
    _stub_dataset(monkeypatch, tmp_path)
    monkeypatch.setenv("REC_MIN_USER_RATINGS", "0")
    assert main([command]) == 2
    assert "REC_MIN_USER_RATINGS" in capsys.readouterr().err


def _cold_start_ratings():
    from cinemate.movielens import Rating

    return [Rating(u, m, 5.0 if (u + m) % 2 else 1.0) for u in range(1, 21) for m in range(10)]


def test_evaluate_command_prints_hybrid_rows(monkeypatch, tmp_path, capsys):
    import cinemate.cli as cli

    ratings = _cold_start_ratings()
    monkeypatch.setattr(cli, "ensure_movielens", lambda dest, name="ml-latest-small": tmp_path)
    monkeypatch.setattr(cli, "parse_ratings", lambda path: iter(ratings))
    argv = ["evaluate", "--k", "5", "--min-overlap", "1", "--top-n", "3"]
    assert main([*argv, "--new-user-ratings", "3", "--blend-full-at", "5,10,30"]) == 0
    out = capsys.readouterr().out
    for t in (5, 10, 30):
        assert f"hybrid(T={t})" in out
    assert main(argv) == 0
    out = capsys.readouterr().out
    assert "hybrid(T=10)" in out and "hybrid(T=30)" in out


@pytest.mark.parametrize("command", ["evaluate", "tune"])
@pytest.mark.parametrize("value", ["0", "-5", "abc"])
def test_blend_full_at_option_rejects_invalid(command, value, capsys):
    assert main([command, "--blend-full-at", value]) == 2
    assert capsys.readouterr().err


def test_evaluate_command_prints_item_based_row(monkeypatch, tmp_path, capsys):
    import cinemate.cli as cli

    ratings = _cold_start_ratings()
    monkeypatch.setattr(cli, "ensure_movielens", lambda dest, name="ml-latest-small": tmp_path)
    monkeypatch.setattr(cli, "parse_ratings", lambda path: iter(ratings))
    argv = ["evaluate", "--k", "5", "--min-overlap", "1", "--top-n", "3"]
    assert main([*argv, "--new-user-ratings", "3", "--item-min-overlap", "2"]) == 0
    assert "item_based" in capsys.readouterr().out
    assert main([*argv, "--item-min-overlap", "0"]) == 2
    assert main([*argv, "--item-lambda", "-1"]) == 2


def _write_csv_dataset(tmp_path):
    """Two groups of users with opposite tastes, 24 ratings each."""
    lines = ["user_id,movie_id,type,user_rating"]
    for u in range(1, 21):
        for m in range(24):
            liked = (m < 12) == (u % 2 == 0)
            lines.append(f"{u},{m},Film,{9 if liked else 2}")
    path = tmp_path / "ratings.csv"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def _forbid_movielens(monkeypatch):
    import cinemate.cli as cli

    def boom(dest, name="ml-latest-small"):
        raise AssertionError("ensure_movielens must not be called")

    monkeypatch.setattr(cli, "ensure_movielens", boom)


def test_evaluate_source_csv(monkeypatch, tmp_path, capsys):
    _forbid_movielens(monkeypatch)
    path = _write_csv_dataset(tmp_path)
    code = main(
        ["evaluate", "--source", "csv", "--ratings-csv", str(path), "--k", "5", "--top-n", "3"]
    )
    out = capsys.readouterr().out
    assert code == 0
    assert "collaborative" in out
    assert "users evaluated:" in out
    assert out.index("dataset:") < out.index("collaborative")


def test_tune_source_csv(monkeypatch, tmp_path, capsys):
    _forbid_movielens(monkeypatch)
    path = _write_csv_dataset(tmp_path)
    code = main(
        [
            "tune",
            "--source",
            "csv",
            "--ratings-csv",
            str(path),
            "--types",
            "film",
            "--k",
            "5",
            "--lambda",
            "1",
            "--min-overlap",
            "1",
            "--top-n",
            "3",
        ]
    )
    out = capsys.readouterr().out
    assert code == 0
    assert out.startswith("dataset:")


@pytest.mark.parametrize("command", ["evaluate", "tune"])
def test_source_csv_argument_errors(monkeypatch, tmp_path, capsys, command):
    _forbid_movielens(monkeypatch)
    path = _write_csv_dataset(tmp_path)
    for argv in (
        ["--source", "csv"],
        ["--source", "csv", "--ratings-csv", str(tmp_path / "missing.csv")],
        ["--source", "csv", "--ratings-csv", str(path), "--rel-threshold", "0"],
        ["--ratings-csv", str(path)],
        ["--rel-threshold", "0.5"],
        ["--types", "Film"],
    ):
        assert main([command, *argv]) == 2
        err = capsys.readouterr().err
        assert err.startswith(f"cinemate {command}: error:")
        assert "Traceback" not in err


def _write_ratings_csv(path, users: int, per_user: int) -> None:
    lines = ["userId,movieId,rating,timestamp"]
    for u in range(1, users + 1):
        lines += [f"{u},{m},{5.0 if (u + m) % 2 else 1.0},1" for m in range(per_user)]
    (path / "ratings.csv").write_text("\n".join(lines) + "\n", encoding="utf-8")


def test_evaluate_ml_32m_with_user_selection(monkeypatch, tmp_path, capsys):
    import cinemate.cli as cli

    seen = {}

    def fake_ensure(dest, name="ml-latest-small"):
        seen["name"] = name
        return tmp_path

    _write_ratings_csv(tmp_path, users=30, per_user=10)
    monkeypatch.setattr(cli, "ensure_movielens", fake_ensure)
    args = ["evaluate", "--dataset", "ml-32m", "--max-users", "12", "--min-user-ratings", "5"]
    args += ["--k", "5", "--lambda", "1", "--min-overlap", "1", "--top-n", "3"]
    assert main(args) == 0
    assert seen["name"] == "ml-32m"
    assert "users evaluated:" in capsys.readouterr().out


def test_dataset_choice_is_validated():
    with pytest.raises(SystemExit):
        main(["evaluate", "--dataset", "ml-1b"])


def test_checksum_error_is_reported(monkeypatch, tmp_path, capsys):
    import cinemate.cli as cli
    from cinemate.datasets import ChecksumError

    def broken(dest, name="ml-latest-small"):
        raise ChecksumError("bad md5")

    monkeypatch.setattr(cli, "ensure_movielens", broken)
    url = f"sqlite:///{tmp_path / 'db.sqlite'}"
    assert main(["import-movielens", "--database-url", url, "--dataset", "ml-32m"]) == 2
    assert "bad md5" in capsys.readouterr().err
    assert main(["evaluate", "--dataset", "ml-32m"]) == 2


def test_dataset_flags_rejected_for_csv_source(capsys):
    assert main(["evaluate", "--source", "csv", "--ratings-csv", "x.csv", "--max-users", "5"]) == 2
    assert "--max-users requires --source movielens" in capsys.readouterr().err


def test_format_table_has_dislike_and_like_share_columns():
    from cinemate.cli import format_table
    from cinemate.evaluation.runner import EvaluationResult, MethodMetrics

    cf = MethodMetrics(0.2, 0.1, 0.5, 0.3, 0.6, dislike_at_k=0.0076, like_share_judged=0.959,
                       judged_users=321)  # fmt: skip
    lines = format_table(EvaluationResult(cf=cf, baselines={}, n_users=1), top_n=5).splitlines()
    assert "dislike@5" in lines[0] and "like_share_judged" in lines[0]
    assert "0.0076" in lines[1] and "0.9590 (n=321)" in lines[1]


def test_metrics_prints_the_likes_only_value_and_the_watchlist_share(tmp_path, capsys):
    from cinemate.db.models import Event, Movie, User
    from cinemate.db.session import create_all, make_engine

    url = f"sqlite:///{tmp_path / 'w.db'}"
    engine = make_engine(url)
    create_all(engine)
    from sqlalchemy.orm import Session

    with Session(engine) as s:
        s.add_all([User(id=1), Movie(id=1, title="a")])
        s.flush()
        for type_ in ("impression", "want"):
            s.add(Event(user_id=1, session_id="s", type=type_, movie_id=1, strategy="fallback"))
        s.commit()
    assert main(["metrics", "--database-url", url]) == 0
    out = capsys.readouterr().out
    assert "good session rate: 1.0000 (1/1 sessions)" in out
    assert "likes only (before the watchlist): 0.0000 (0/1)" in out
    assert "watchlist share of reactions: 1.0000" in out


def test_indexnow_requires_key(monkeypatch, capsys):
    monkeypatch.delenv("INDEXNOW_KEY", raising=False)
    assert main(["indexnow", "https://mycinemate.com/"]) == 2
    assert "INDEXNOW_KEY" in capsys.readouterr().err


def test_indexnow_sends(monkeypatch, capsys):
    sent = {}

    def fake(urls, key, site):
        sent.update(urls=urls, key=key, site=site)
        return len(urls)

    monkeypatch.setenv("INDEXNOW_KEY", "abcdef0123456789")
    monkeypatch.setattr("cinemate.cli.submit_urls", fake)
    assert main(["indexnow", "https://mycinemate.com/"]) == 0
    assert sent["urls"] == ["https://mycinemate.com/"]
    assert "sent 1" in capsys.readouterr().out
