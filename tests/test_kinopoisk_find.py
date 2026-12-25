import csv
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

import cinemate.cli as cli
from cinemate.db.kinopoisk_find import find_missing
from cinemate.db.kinopoisk_review import apply_decisions, export_review
from cinemate.db.models import ExternalRating, KinopoiskReview, Movie, MovieExternalId
from cinemate.db.session import create_all, make_engine
from cinemate.tmdb import TmdbClient, TmdbDetails, TmdbError, TmdbSearchItem

NOW = datetime(2026, 12, 25, 12, 0, tzinfo=UTC)


def hit(tmdb_id, original="Seven Reasons", year=2012, kind="movie", title=None):
    return TmdbSearchItem(kind, tmdb_id, title or original, original, year, None)


class FakeTmdb(TmdbClient):
    """``results``: (query, language) -> search results; ``runtime`` by pair for details."""

    def __init__(self, results=None, runtimes=None, missing=()):
        self.results = results or {}
        self.runtimes = runtimes or {}
        self.missing = set(missing)
        self.searched = []
        self.fetched = []

    def search(self, query, language, page=1):
        self.searched.append((query, language))
        return self.results.get((query, language), [])

    def fetch_details(self, tmdb_type, tmdb_id, *args, **kw):
        self.fetched.append((tmdb_type, tmdb_id))
        if (tmdb_type, tmdb_id) in self.missing:
            return None
        return TmdbDetails(
            tmdb_type=tmdb_type,
            tmdb_id=tmdb_id,
            title=f"T{tmdb_id}",
            original_title=f"O{tmdb_id}",
            year=2012,
            poster_path=None,
            runtime=self.runtimes.get((tmdb_type, tmdb_id), 100),
            imdb_id=f"tt{tmdb_id:07d}",
        )


@pytest.fixture
def session():
    engine = make_engine("sqlite://")
    create_all(engine)
    with Session(engine) as s:
        yield s


def add_case(
    session,
    kp=1,
    title="7 причин влюбиться",
    original="Seven Reasons",
    year=2012,
    votes=147000,
    kind="unmatched",
    media="movie",
    checked=None,
):
    row = KinopoiskReview(
        kp_id=kp,
        kind=kind,
        title=title,
        original_title=original,
        year=year,
        media_type=media,
        rating=7.1,
        votes=votes,
        first_seen_at=NOW,
        last_seen_at=NOW,
        tmdb_checked_at=checked,
    )
    session.add(row)
    session.commit()
    return row


def run(session, client, **kw):
    kw.setdefault("now", lambda: NOW)
    stats = find_missing(session, client, **kw)
    session.expire_all()
    return stats


def movies(session):
    return session.scalar(select(func.count()).select_from(Movie))


def test_exact_match_adds_the_movie_links_and_rates(session):
    add_case(session)
    client = FakeTmdb({("Seven Reasons", "en-US"): [hit(5)]})
    stats = run(session, client)
    assert (stats.checked, stats.found, stats.added, stats.linked) == (1, 1, 1, 0)
    movie = session.scalar(select(Movie).where(Movie.tmdb_id == 5))
    assert movie.tmdb_type == "movie"
    assert session.get(MovieExternalId, ("kinopoisk", "1")).movie_id == movie.id
    rating = session.get(ExternalRating, (movie.id, "kinopoisk"))
    assert (rating.value, rating.votes) == (7.1, 147000)
    assert session.get(KinopoiskReview, 1) is None  # the case is closed


def test_year_off_by_one_is_reliable(session):
    add_case(session)
    stats = run(session, FakeTmdb({("Seven Reasons", "en-US"): [hit(5, year=2013)]}))
    assert stats.added == 1


def test_russian_title_is_searched_after_the_original(session):
    add_case(session, original="Latin Name")
    client = FakeTmdb(
        {("7 причин влюбиться", "ru-RU"): [hit(6, original="Другое", title="7 причин влюбиться")]}
    )
    stats = run(session, client)
    assert client.searched == [("Latin Name", "en-US"), ("7 причин влюбиться", "ru-RU")]
    assert stats.added == 1


def test_russian_step_needs_a_non_latin_original_when_kp_has_a_latin_one(session):
    add_case(session, original="Latin Name")
    client = FakeTmdb(
        {("7 причин влюбиться", "ru-RU"): [hit(6, original="Other", title="7 причин влюбиться")]}
    )
    assert run(session, client).added == 0


def test_no_original_title_uses_the_russian_one_in_both_steps(session):
    add_case(session, title="Вдовы", original=None, year=1976)
    client = FakeTmdb({("Вдовы", "ru-RU"): [hit(7, original="Вдовы", year=1976)]})
    assert run(session, client).added == 1
    assert client.searched[0] == ("Вдовы", "en-US")


@pytest.mark.parametrize(
    ("results", "field"),
    [
        ([hit(5), hit(6)], "several"),
        ([hit(5, year=2000)], "not_found"),
        ([hit(5, kind="tv")], "not_found"),
        ([hit(5, original="Another Film")], "not_found"),
        ([], "not_found"),
    ],
    ids=["two variants", "other year", "other type", "other title", "nothing"],
)
def test_unreliable_results_stay_in_the_review(session, results, field):
    add_case(session)
    stats = run(session, FakeTmdb({("Seven Reasons", "en-US"): results}))
    assert getattr(stats, field) == 1 and stats.added == 0
    assert movies(session) == 0
    assert session.get(KinopoiskReview, 1).tmdb_checked_at is not None
    assert session.get(MovieExternalId, ("kinopoisk", "1")) is None


def test_short_film_stays_in_the_review(session):
    add_case(session)
    client = FakeTmdb({("Seven Reasons", "en-US"): [hit(5)]}, runtimes={("movie", 5): 12})
    stats = run(session, client)
    assert (stats.found, stats.refused, stats.added) == (1, 1, 0)
    assert movies(session) == 0 and session.get(KinopoiskReview, 1) is not None


def test_movie_already_in_the_catalog_is_linked_not_duplicated(session):
    old = Movie(title="Seven Reasons", year=2012, tmdb_type="movie", tmdb_id=5, runtime=100)
    session.add(old)
    session.commit()
    add_case(session)
    client = FakeTmdb({("Seven Reasons", "en-US"): [hit(5)]})
    stats = run(session, client)
    assert (stats.linked, stats.added) == (1, 0)
    assert movies(session) == 1 and client.fetched == []
    assert session.get(MovieExternalId, ("kinopoisk", "1")).movie_id == old.id
    assert session.get(ExternalRating, (old.id, "kinopoisk")) is not None


def test_catalog_movie_with_another_kp_id_is_left_to_a_human(session):
    old = Movie(title="Seven Reasons", year=2012, tmdb_type="movie", tmdb_id=5, runtime=100)
    session.add(old)
    session.flush()
    session.add(MovieExternalId(source="kinopoisk", external_id="99", movie_id=old.id))
    session.commit()
    add_case(session)
    stats = run(session, FakeTmdb({("Seven Reasons", "en-US"): [hit(5)]}))
    assert (stats.refused, stats.linked) == (1, 0)
    assert session.get(MovieExternalId, ("kinopoisk", "1")) is None


def test_dry_run_writes_nothing_and_a_real_run_is_not_repeated(session):
    add_case(session, kp=1)
    add_case(session, kp=2, title="Нет", original="Nothing", votes=5000)
    client = FakeTmdb({("Seven Reasons", "en-US"): [hit(5)]})
    stats = run(session, client, dry_run=True)
    assert (stats.checked, stats.added) == (2, 1)
    assert movies(session) == 0 and session.scalar(select(func.count(MovieExternalId.source))) == 0
    assert all(c.tmdb_checked_at is None for c in session.scalars(select(KinopoiskReview)))
    assert session.get(KinopoiskReview, 1) is not None

    run(session, client)
    assert movies(session) == 1
    client.searched.clear()
    again = run(session, client)  # kp 2 was checked a moment ago
    assert again.checked == 0 and client.searched == []
    later = run(session, client, now=lambda: NOW + timedelta(days=31))
    assert later.checked == 1 and client.searched  # a month later it is searched again


def test_order_votes_limit_and_min_votes(session):
    add_case(session, kp=1, votes=2000, original="A")
    add_case(session, kp=2, votes=9000, original="B")
    add_case(session, kp=3, votes=500, original="C")
    add_case(session, kp=4, votes=None, original="D")
    add_case(session, kp=5, votes=99999, original="E", kind="ambiguous")
    client = FakeTmdb()
    run(session, client, limit=1)
    assert [q for q, lang in client.searched if lang == "en-US"] == ["B"]
    client.searched.clear()
    run(session, client)
    assert [q for q, lang in client.searched if lang == "en-US"] == [
        "A"
    ]  # 3 and 4 are below the threshold
    client.searched.clear()
    run(session, client, min_votes=100)
    assert [q for q, lang in client.searched if lang == "en-US"] == ["C"]


def test_decided_cases_are_not_searched(session):
    row = add_case(session)
    row.decision = "skip"
    session.commit()
    client = FakeTmdb()
    assert run(session, client).checked == 0 and client.searched == []


def test_tmdb_error_ends_the_run_and_keeps_the_done_part(session):
    add_case(session, kp=1, votes=9000)
    add_case(session, kp=2, votes=100000, original="Boom")

    class Failing(FakeTmdb):
        def search(self, query, language, page=1):
            if query == "Seven Reasons":
                raise TmdbError("boom")
            return super().search(query, language, page)

    client = Failing({("Boom", "en-US"): []})
    with pytest.raises(TmdbError):
        run(session, client)
    session.expire_all()
    assert session.get(KinopoiskReview, 2).tmdb_checked_at is not None
    assert session.get(KinopoiskReview, 1).tmdb_checked_at is None


def test_variants_go_to_the_export_in_tmdb_urls(session, tmp_path):
    add_case(session)
    run(session, FakeTmdb({("Seven Reasons", "en-US"): [hit(5), hit(6, year=2012)]}))
    out = tmp_path / "r.csv"
    assert export_review(session, out) == 1
    (row,) = list(csv.DictReader(out.open(encoding="utf-8")))
    assert row["tmdb_urls"] == (
        "https://www.themoviedb.org/movie/5 | https://www.themoviedb.org/movie/6"
    )
    assert row["candidate_years"] == "2012 | 2012" and row["movie_ids"] == " | "


# ------------------------------------------------------------------ apply


def write_decision(tmp_path, kp, decision):
    path = tmp_path / "d.csv"
    path.write_text(f"kp_id,decision\n{kp},{decision}\n", encoding="utf-8")
    return path


def test_apply_tmdb_decision_adds_a_missing_movie(session, tmp_path):
    add_case(session)
    client = FakeTmdb()
    stats = apply_decisions(session, write_decision(tmp_path, 1, "tmdb:movie/55"), client=client)
    assert (stats.applied, stats.errors) == (1, [])
    movie = session.scalar(select(Movie).where(Movie.tmdb_id == 55))
    assert session.get(MovieExternalId, ("kinopoisk", "1")).movie_id == movie.id
    assert session.get(ExternalRating, (movie.id, "kinopoisk")) is not None
    assert session.get(KinopoiskReview, 1).decision == "tmdb:movie/55"


def test_apply_tmdb_404_is_an_error_of_that_row_only(session, tmp_path):
    add_case(session, kp=1)
    add_case(session, kp=2, votes=10)
    path = tmp_path / "d.csv"
    path.write_text("kp_id,decision\n1,tmdb:movie/404\n2,tmdb:tv/8\n", encoding="utf-8")
    stats = apply_decisions(session, path, client=FakeTmdb(missing=[("movie", 404)]))
    assert stats.applied == 1 and [line for line, _ in stats.errors] == [2]
    assert movies(session) == 1 and session.get(KinopoiskReview, 1).decision is None


def test_apply_tmdb_error_is_an_error_of_that_row(session, tmp_path):
    add_case(session)

    class Down(FakeTmdb):
        def fetch_details(self, *args, **kw):
            raise TmdbError("down")

    stats = apply_decisions(session, write_decision(tmp_path, 1, "tmdb:movie/5"), client=Down())
    assert (stats.applied, len(stats.errors)) == (0, 1) and movies(session) == 0


def test_apply_without_a_client_still_needs_the_movie_in_the_catalog(session, tmp_path):
    add_case(session)
    stats = apply_decisions(session, write_decision(tmp_path, 1, "tmdb:movie/5"))
    assert (stats.applied, len(stats.errors)) == (0, 1)


# ------------------------------------------------------------------ CLI


@pytest.fixture
def url(tmp_path, monkeypatch):
    db = f"sqlite:///{tmp_path / 'a.db'}"
    engine = make_engine(db)
    create_all(engine)
    with Session(engine) as s:
        add_case(s)
    monkeypatch.setenv("TMDB_API_KEY", "key")
    return db


def test_cli_find_missing_prints_the_summary(url, monkeypatch, capsys):
    clients = []

    def make(args, key):
        clients.append(args.rps)
        return FakeTmdb({("Seven Reasons", "en-US"): [hit(5)]})

    monkeypatch.setattr(cli, "_bulk_client", make)
    code = cli.main(
        [
            "kinopoisk-review",
            "find-missing",
            "--database-url",
            url,
            "--rps",
            "3",
            "--min-votes",
            "1",
        ]
    )
    out = capsys.readouterr().out
    assert code == 0 and clients == [3.0]
    assert "checked: 1, found: 1, added: 1, linked: 0, several variants: 0" in out
    assert "refused: 0, not found: 0" in out


def test_cli_find_missing_dry_run_writes_nothing(url, monkeypatch, capsys):
    monkeypatch.setattr(
        cli, "_bulk_client", lambda a, k: FakeTmdb({("Seven Reasons", "en-US"): [hit(5)]})
    )
    assert cli.main(["kinopoisk-review", "find-missing", "--database-url", url, "--dry-run"]) == 0
    assert "(dry run) checked: 1, found: 1, added: 1" in capsys.readouterr().out
    with Session(make_engine(url)) as s:
        assert movies(s) == 0 and s.get(KinopoiskReview, 1).tmdb_checked_at is None


def test_cli_find_missing_needs_the_api_key(url, monkeypatch, capsys):
    monkeypatch.delenv("TMDB_API_KEY")
    assert cli.main(["kinopoisk-review", "find-missing", "--database-url", url]) == 2
    assert "TMDB_API_KEY" in capsys.readouterr().err


def test_cli_find_missing_rate_limit_is_exit_1(url, monkeypatch, capsys):
    class Limited(FakeTmdb):
        def search(self, *args, **kw):
            raise TmdbError("limit")

    monkeypatch.setattr(cli, "_bulk_client", lambda a, k: Limited())
    assert cli.main(["kinopoisk-review", "find-missing", "--database-url", url]) == 1
    assert "limit" in capsys.readouterr().err
