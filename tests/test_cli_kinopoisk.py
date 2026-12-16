import pytest
from sqlalchemy.orm import Session

import cinemate.cli as cli
from cinemate.db.models import ExternalRating, KinopoiskSyncRun, Movie, MovieExternalId
from cinemate.db.session import create_all, make_engine
from cinemate.kinopoisk import KinopoiskStop, KpItem

COMMAND = "sync-kinopoisk-ratings"


class FakeClient:
    instances: list["FakeClient"] = []
    pages: dict = {}

    def __init__(self, delay=4.0, **kwargs):
        self.delay = delay
        self.asked: list[int] = []
        FakeClient.instances.append(self)

    def check_robots(self):
        pass

    def fetch_page(self, page):
        self.asked.append(page)
        result = FakeClient.pages[page]
        if isinstance(result, Exception):
            raise result
        return result


@pytest.fixture(autouse=True)
def fake_client(monkeypatch, tmp_path):
    FakeClient.instances = []
    FakeClient.pages = {p: [KpItem(p, "movie", f"T{p}", None, 2000, 7.0, 10)] for p in range(1, 9)}
    monkeypatch.setattr(cli, "KinopoiskClient", FakeClient)
    monkeypatch.setattr(cli, "WIKIDATA_PATH", tmp_path / "none.csv")
    monkeypatch.delenv("KINOPOISK_DELAY", raising=False)
    monkeypatch.setenv("KINOPOISK_SYNC", "on")


@pytest.fixture
def url(tmp_path):
    db = f"sqlite:///{tmp_path / 'cli.db'}"
    engine = make_engine(db)
    create_all(engine)
    with Session(engine) as session:
        session.add(Movie(id=1, title="T1", year=2000, tmdb_type="movie", tmdb_id=1))
        session.add(MovieExternalId(source="kinopoisk", external_id="1", movie_id=1))
        session.commit()
    return db


def run(url, *extra):
    return cli.main([COMMAND, "--database-url", url, *extra])


def count(url, model):
    with Session(make_engine(url)) as session:
        return session.query(model).count()


@pytest.mark.parametrize("value", [None, "", "off", "1", "true"])
def test_switch_off_asks_for_nothing(monkeypatch, url, capsys, value):
    if value is None:
        monkeypatch.delenv("KINOPOISK_SYNC")
    else:
        monkeypatch.setenv("KINOPOISK_SYNC", value)
    assert run(url) == 0
    assert "сбор рейтингов Кинопоиска выключен (KINOPOISK_SYNC)" in capsys.readouterr().out
    assert FakeClient.instances == [] and count(url, KinopoiskSyncRun) == 0


def test_max_pages_and_summary(url, capsys):
    assert run(url, "--max-pages", "3") == 0
    out = capsys.readouterr().out
    assert FakeClient.instances[0].asked == [1, 2, 3]
    assert "page 3:" in out
    assert "pages: 3" in out and "matched: 1" in out and "unmatched: 2" in out
    assert count(url, ExternalRating) == 1


def test_dry_run_writes_nothing(url):
    assert run(url, "--dry-run", "--max-pages", "2") == 0
    assert count(url, KinopoiskSyncRun) == 0 and count(url, ExternalRating) == 0


def test_restart_and_resume_only_exclude_each_other(url, capsys):
    assert run(url, "--restart", "--resume-only") == 2
    assert "exclude each other" in capsys.readouterr().err
    assert FakeClient.instances == []


def test_resume_only_without_a_run_says_so_and_exits_0(url, capsys):
    assert run(url, "--resume-only") == 0
    assert "незавершённого прогона нет" in capsys.readouterr().out
    assert FakeClient.instances[0].asked == []


def test_captcha_exit_code_3_then_resume_only_continues(url, capsys):
    FakeClient.pages[3] = KinopoiskStop(
        3, "Кинопоиск показывает капчу, прогон остановлен на странице 3"
    )
    assert run(url) == 3
    assert "капчу" in capsys.readouterr().err
    FakeClient.pages[3] = [KpItem(3, "movie", "T3", None, 2000, 7.0, 10)]
    FakeClient.pages[5] = []  # end of the data: stops the run through an error we do not care about
    run(url, "--resume-only", "--max-pages", "4")
    assert FakeClient.instances[1].asked == [3, 4]


def test_layout_change_exit_code_4(url, capsys):
    FakeClient.pages[1] = KinopoiskStop(4, "на странице 1 не найдено ни одной карточки")
    assert run(url) == 4
    assert "не найдено ни одной карточки" in capsys.readouterr().err


@pytest.mark.parametrize("args", [["--delay", "1.5"], ["--delay", "0"]])
def test_delay_below_two_seconds_is_an_error(url, args, capsys):
    assert run(url, *args) == 2
    assert "at least 2" in capsys.readouterr().err and FakeClient.instances == []


def test_delay_order_flag_then_env_then_default(url, monkeypatch):
    run(url, "--max-pages", "1")
    monkeypatch.setenv("KINOPOISK_DELAY", "7")
    run(url, "--max-pages", "1", "--restart")
    run(url, "--max-pages", "1", "--restart", "--delay", "3")
    assert [c.delay for c in FakeClient.instances] == [4.0, 7.0, 3.0]


def test_bad_delay_in_the_environment_is_exit_2(url, monkeypatch, capsys):
    monkeypatch.setenv("KINOPOISK_DELAY", "fast")
    assert run(url) == 2
    assert "KINOPOISK_DELAY" in capsys.readouterr().err


def test_bad_database_url_is_exit_2(capsys):
    assert cli.main([COMMAND, "--database-url", "nonsense"]) == 2


def test_wikidata_file_is_used_when_present(url, tmp_path, monkeypatch):
    path = tmp_path / "wd.csv"
    path.write_text("kp_id,tmdb_type,tmdb_id,imdb_id\n2,movie,77,\n", encoding="utf-8")
    monkeypatch.setattr(cli, "WIKIDATA_PATH", path)
    with Session(make_engine(url)) as session:
        session.add(Movie(id=2, title="Zzz", year=1, tmdb_type="movie", tmdb_id=77))
        session.commit()
    assert run(url, "--max-pages", "2") == 0
    with Session(make_engine(url)) as session:
        assert session.get(MovieExternalId, ("kinopoisk", "2")).movie_id == 2


def test_help_lists_the_options():
    with pytest.raises(SystemExit) as exit_:
        cli.build_parser().parse_args([COMMAND, "--help"])
    assert exit_.value.code == 0
