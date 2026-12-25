import csv
from datetime import UTC, datetime

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

import cinemate.cli as cli
from cinemate.db.kinopoisk_review import apply_decisions, export_review
from cinemate.db.kinopoisk_sync import sync_kinopoisk_ratings
from cinemate.db.models import ExternalRating, KinopoiskReview, Movie, MovieExternalId
from cinemate.db.session import create_all, make_engine
from cinemate.kinopoisk import KpItem

NOW = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)


def item(kp, rating=7.5, votes=1000, title="Название", original=None, year=2000, kind="movie"):
    return KpItem(kp, kind, title, original, year, rating, votes)


class FakeClient:
    def __init__(self, items):
        self.items = items

    def check_robots(self):
        pass

    def fetch_page(self, page):
        return self.items if page == 1 else []


@pytest.fixture
def session():
    engine = make_engine("sqlite://")
    create_all(engine)
    with Session(engine) as s:
        yield s


def add_movie(session, title="Название", year=2000, tmdb=("movie", None), kp=None, runtime=None):
    movie = Movie(title=title, year=year, tmdb_type=tmdb[0], tmdb_id=tmdb[1], runtime=runtime)
    session.add(movie)
    session.flush()
    for k in [kp] if isinstance(kp, int) else (kp or []):
        session.add(MovieExternalId(source="kinopoisk", external_id=str(k), movie_id=movie.id))
    session.commit()
    return movie


def sync(session, items, **kw):
    return sync_kinopoisk_ratings(session, FakeClient(items), max_pages=1, now=lambda: NOW, **kw)


def kp_rating(session, movie_id):
    row = session.get(ExternalRating, (movie_id, "kinopoisk"))
    return (row.value, row.votes) if row else None


def case(session, kp):
    session.expire_all()
    return session.get(KinopoiskReview, kp)


# ------------------------------------------------------------------ sync


def test_second_kp_id_for_a_movie_is_a_duplicate_and_does_not_overwrite(session):
    movie = add_movie(session, kp=10)
    sync(session, [item(10, 8.0, 5000)])
    sync(session, [item(11, 3.0, 40)])
    assert kp_rating(session, movie.id) == (8.0, 5000)
    assert session.get(MovieExternalId, ("kinopoisk", "11")) is None
    new, old = case(session, 11), case(session, 10)
    assert (new.kind, new.candidates, new.votes) == ("duplicate", str(movie.id), 40)
    assert (old.kind, old.candidates) == ("duplicate", str(movie.id))
    assert (old.rating, old.votes) == (8.0, 5000)  # taken from the catalog: not on this page


@pytest.mark.parametrize("order", [(10, 11), (11, 10)])
def test_duplicate_pair_stays_listed_in_later_runs(session, order):
    movie = add_movie(session, kp=10)
    sync(session, [item(11, 3.0, 40)])
    for _ in range(2):
        sync(session, [item(kp, 8.0 if kp == 10 else 3.0, 5000) for kp in order], restart=True)
    assert {r.kp_id for r in session.scalars(select(KinopoiskReview))} == {10, 11}
    assert kp_rating(session, movie.id) == (8.0, 5000)


def test_resolved_rival_removes_the_other_open_row(session):
    add_movie(session, kp=10)
    sync(session, [item(11, 3.0, 40)])
    case(session, 11).decision = "skip"
    session.commit()
    sync(session, [item(10, 8.0, 5000)], restart=True)
    assert case(session, 10) is None


def test_movie_with_two_links_from_an_earlier_run_is_a_duplicate(session):
    movie = add_movie(session, kp=[10, 11])
    outcome = sync(session, [item(10, 8.0, 5000), item(11, 3.0, 40)])
    run = outcome.run
    assert (run.duplicates, run.matched, run.updated) == (2, 0, 0)
    assert kp_rating(session, movie.id) is None
    assert {r.kp_id for r in session.scalars(select(KinopoiskReview))} == {10, 11}


def test_run_writes_and_refreshes_the_list(session):
    add_movie(session, title="Один", year=2001)
    add_movie(session, title="Двойник", year=1999, tmdb=("movie", 1))
    add_movie(session, title="Двойник", year=1999, tmdb=("movie", 2))
    first = sync(session, [item(1, title="Нет", year=1800), item(2, title="Двойник", year=1999)])
    assert (first.run.unmatched, first.run.ambiguous) == (1, 1)
    rows = {r.kp_id: r for r in session.scalars(select(KinopoiskReview))}
    assert rows[1].kind == "unmatched" and rows[2].kind == "ambiguous"
    assert len(rows[2].candidates.split(",")) == 2
    later = datetime(2026, 12, 27, tzinfo=UTC)
    sync_kinopoisk_ratings(
        session,
        FakeClient([item(1, 9.0, 77, title="Нет", year=1800)]),
        max_pages=1,
        restart=True,
        now=lambda: later,
    )
    row = case(session, 1)
    assert (row.rating, row.votes) == (9.0, 77)
    assert row.first_seen_at.replace(tzinfo=UTC) == NOW
    assert row.last_seen_at.replace(tzinfo=UTC) == later


def test_dry_run_does_not_touch_the_list(session):
    add_movie(session, kp=10)
    outcome = sync(session, [item(10), item(11, title="Нет", year=1800), item(12)], dry_run=True)
    assert (outcome.run.duplicates, outcome.run.unmatched) == (1, 1)
    assert session.scalars(select(KinopoiskReview)).first() is None


def test_matched_card_leaves_the_open_list(session):
    session.add(KinopoiskReview(kp_id=5, kind="unmatched", first_seen_at=NOW, last_seen_at=NOW))
    add_movie(session, title="Нашёлся", year=2005)
    session.commit()
    sync(session, [item(5, title="Нашёлся", year=2005)])
    assert case(session, 5) is None


def test_skipped_kp_id_is_ignored(session):
    session.add(
        KinopoiskReview(
            kp_id=5, kind="unmatched", first_seen_at=NOW, last_seen_at=NOW, decision="skip"
        )
    )
    add_movie(session, title="Нашёлся", year=2005)
    session.commit()
    outcome = sync(session, [item(5, title="Нашёлся", year=2005)])
    assert (outcome.run.matched, outcome.run.unmatched) == (0, 0)
    assert session.get(MovieExternalId, ("kinopoisk", "5")) is None
    assert case(session, 5).decision == "skip"


# ------------------------------------------------------------------ export


def read_csv(path):
    with path.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def test_export_order_columns_and_filters(session, tmp_path):
    add_movie(session, title="Рядом", year=2001, runtime=13)
    add_movie(session, title="Двойник", year=1999, tmdb=("movie", 1))
    add_movie(session, title="Двойник", year=1999, tmdb=("movie", 2))
    sync(
        session,
        [
            item(1, votes=10, title="Мало", year=1800),
            item(2, votes=500, title="Рядом", year=2000),
            item(3, votes=900, title="Двойник", year=1999),
        ],
    )
    session.add(
        KinopoiskReview(
            kp_id=9, kind="unmatched", first_seen_at=NOW, last_seen_at=NOW, decision="skip"
        )
    )
    session.commit()
    out = tmp_path / "sub" / "r.csv"
    assert export_review(session, out) == 3
    rows = read_csv(out)
    assert list(rows[0]) == [
        "kp_id", "kp_url", "kind", "title", "original_title", "year", "type", "rating",
        "votes", "movie_ids", "candidate_titles", "candidate_years", "tmdb_urls", "hint",
        "decision",
    ]  # fmt: skip
    assert [r["kp_id"] for r in rows] == ["3", "2", "1"]
    assert rows[0]["kind"] == "ambiguous" and len(rows[0]["movie_ids"].split(" | ")) == 2
    assert "https://www.themoviedb.org/movie/1" in rows[0]["tmdb_urls"]
    assert rows[1]["kp_url"] == "https://www.kinopoisk.ru/film/2/"
    assert rows[0]["decision"] == ""
    assert export_review(session, out, kind="unmatched", limit=1) == 1
    assert [r["kp_id"] for r in read_csv(out)] == ["2"]


def test_export_hints_same_title_with_year_off_by_one(session, tmp_path):
    near = add_movie(session, title="Рядом", year=2001, runtime=13)
    add_movie(session, title="Рядом", year=2005)
    add_movie(session, title="Рядом", year=2001, tmdb=("tv", 4), runtime=13)
    sync(session, [item(2, title="Рядом", year=2000)])
    assert session.get(MovieExternalId, ("kinopoisk", "2")) is None  # nothing is linked
    export_review(session, tmp_path / "r.csv")
    row = read_csv(tmp_path / "r.csv")[0]
    assert row["movie_ids"] == str(near.id)
    assert row["hint"] == "год ±1" and row["candidate_years"] == "2001"


# ------------------------------------------------------------------ apply


def write_decisions(tmp_path, session, decisions):
    out = tmp_path / "r.csv"
    export_review(session, out)
    rows = read_csv(out)
    for r in rows:
        r["decision"] = decisions.get(int(r["kp_id"]), "")
    with out.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    return out


def test_apply_movie_decision_links_and_rates_at_once(session, tmp_path):
    movie = add_movie(session, title="Рядом", year=2001, runtime=13)
    sync(session, [item(2, 6.5, 321, title="Рядом", year=2000)])
    stats = apply_decisions(session, write_decisions(tmp_path, session, {2: f"movie:{movie.id}"}))
    assert (stats.applied, stats.skipped, stats.errors) == (1, 0, [])
    assert session.get(MovieExternalId, ("kinopoisk", "2")).movie_id == movie.id
    assert kp_rating(session, movie.id) == (6.5, 321)
    assert case(session, 2).decision == f"movie:{movie.id}" and case(session, 2).decided_at
    # the next run updates it and the case is not open any more
    sync_kinopoisk_ratings(
        session,
        FakeClient([item(2, 6.9, 400, title="Рядом", year=2000)]),
        max_pages=1,
        restart=True,
        now=lambda: NOW,
    )
    assert kp_rating(session, movie.id) == (6.9, 400)
    assert export_review(session, tmp_path / "again.csv") == 0


def test_apply_tmdb_decision_and_missing_movie_is_a_row_error(session, tmp_path):
    movie = add_movie(session, title="Серия", year=2010, tmdb=("tv", 77))
    sync(session, [item(2, title="Нет", year=1800), item(3, title="Нет2", year=1800)])
    path = write_decisions(tmp_path, session, {2: "tmdb:tv/77", 3: "tmdb:movie/999"})
    stats = apply_decisions(session, path)
    assert stats.applied == 1 and len(stats.errors) == 1
    line, reason = stats.errors[0]
    assert line in (2, 3) and "999" in reason
    assert session.get(MovieExternalId, ("kinopoisk", "2")).movie_id == movie.id
    assert case(session, 3).decision is None  # an error row changes nothing


def test_decision_text_is_case_insensitive(session, tmp_path):
    sync(session, [item(2, title="Нет", year=1800)])
    stats = apply_decisions(session, write_decisions(tmp_path, session, {2: " SKIP "}))
    assert stats.applied == 1 and case(session, 2).decision == "skip"


@pytest.mark.parametrize("text", ["бред", "movie:abc", "tmdb:film/1", "tmdb:tv/x"])
def test_apply_bad_decision_text_is_an_error(session, tmp_path, text):
    sync(session, [item(2, title="Нет", year=1800)])
    stats = apply_decisions(session, write_decisions(tmp_path, session, {2: text}))
    assert (stats.applied, len(stats.errors)) == (0, 1)


def test_apply_unknown_kp_id_and_missing_movie(session, tmp_path):
    sync(session, [item(2, title="Нет", year=1800)])
    path = tmp_path / "r.csv"
    path.write_text("kp_id,decision\n77,skip\nabc,skip\n2,movie:12345\n", encoding="utf-8")
    stats = apply_decisions(session, path)
    assert (stats.applied, [line for line, _ in stats.errors]) == (0, [2, 3, 4])


def test_apply_skip_is_final_and_blank_stays_open(session, tmp_path):
    sync(session, [item(2, title="Нет", year=1800), item(3, title="Нет2", year=1800)])
    stats = apply_decisions(session, write_decisions(tmp_path, session, {2: "skip"}))
    assert (stats.applied, stats.skipped) == (1, 1)
    assert case(session, 2).decision == "skip" and case(session, 3).decision is None
    sync_kinopoisk_ratings(
        session,
        FakeClient([item(2, title="Нет", year=1800), item(3, title="Нет2", year=1800)]),
        max_pages=1,
        restart=True,
        now=lambda: NOW,
    )
    assert export_review(session, tmp_path / "again.csv") == 1


def test_apply_twice_changes_nothing(session, tmp_path):
    movie = add_movie(session, title="Рядом", year=2001, runtime=13)
    sync(session, [item(2, 6.5, 321, title="Рядом", year=2000), item(3, title="Нет", year=1800)])
    path = write_decisions(tmp_path, session, {2: f"movie:{movie.id}", 3: "skip"})
    apply_decisions(session, path)
    again = apply_decisions(session, path)
    assert (again.applied, again.skipped, again.errors) == (0, 2, [])
    assert kp_rating(session, movie.id) == (6.5, 321)


def test_duplicate_decision_pins_one_id_and_skips_the_other(session, tmp_path):
    movie = add_movie(session, kp=10)
    sync(session, [item(10, 8.0, 5000)])
    sync(session, [item(11, 3.0, 40)])
    stats = apply_decisions(session, write_decisions(tmp_path, session, {11: f"movie:{movie.id}"}))
    assert stats.applied == 1 and stats.errors == []
    links = session.scalars(
        select(MovieExternalId).where(MovieExternalId.source == "kinopoisk")
    ).all()
    assert [(link.external_id, link.movie_id) for link in links] == [("11", movie.id)]
    assert kp_rating(session, movie.id) == (3.0, 40)
    assert case(session, 10).decision == "skip"
    # the next run keeps the pinned id and ignores the skipped one
    outcome = sync(session, [item(10, 8.0, 5000), item(11, 3.5, 41)])
    assert (outcome.run.matched, outcome.run.duplicates) == (1, 0)
    assert kp_rating(session, movie.id) == (3.5, 41)


def test_duplicate_keeps_the_old_id_when_the_new_one_is_skipped(session, tmp_path):
    movie = add_movie(session, kp=10)
    sync(session, [item(10, 8.0, 5000)])
    sync(session, [item(11, 3.0, 40)])
    apply_decisions(session, write_decisions(tmp_path, session, {11: "skip"}))
    assert session.get(MovieExternalId, ("kinopoisk", "10")).movie_id == movie.id
    assert kp_rating(session, movie.id) == (8.0, 5000)
    outcome = sync(session, [item(10, 8.1, 5001), item(11, 3.0, 40)])
    assert (outcome.run.matched, outcome.run.duplicates) == (1, 0)


def test_duplicate_other_id_with_own_decision_is_not_overridden(session, tmp_path):
    first = add_movie(session, kp=10)
    other = add_movie(session, title="Другой", year=1990, tmdb=("movie", 5))
    sync(session, [item(10, 8.0, 5000)])
    sync(session, [item(11, 3.0, 40)])
    path = write_decisions(tmp_path, session, {11: f"movie:{first.id}", 10: f"movie:{other.id}"})
    stats = apply_decisions(session, path)
    assert stats.errors == []
    assert session.get(MovieExternalId, ("kinopoisk", "11")).movie_id == first.id
    assert session.get(MovieExternalId, ("kinopoisk", "10")).movie_id == other.id
    assert case(session, 10).decision == f"movie:{other.id}"


def test_two_ids_for_one_movie_in_a_file_is_an_error_for_the_second(session, tmp_path):
    movie = add_movie(session, title="Рядом", year=2001, runtime=13)
    sync(session, [item(2, title="Нет", year=1800), item(3, title="Нет2", year=1800)])
    stats = apply_decisions(
        session,
        write_decisions(tmp_path, session, {2: f"movie:{movie.id}", 3: f"movie:{movie.id}"}),
    )
    assert (stats.applied, len(stats.errors)) == (1, 1)


def test_file_without_decision_column_is_rejected(session, tmp_path):
    path = tmp_path / "r.csv"
    path.write_text("kp_id\n1\n", encoding="utf-8")
    with pytest.raises(ValueError, match="decision"):
        apply_decisions(session, path)


# ------------------------------------------------------------------ CLI


@pytest.fixture
def url(tmp_path):
    db = f"sqlite:///{tmp_path / 'cli.db'}"
    engine = make_engine(db)
    create_all(engine)
    with Session(engine) as s:
        movie = add_movie(s, title="Рядом", year=2001, runtime=13)
        s.add(
            KinopoiskReview(
                kp_id=2,
                kind="unmatched",
                title="Рядом",
                year=2000,
                media_type="movie",
                rating=6.5,
                votes=321,
                first_seen_at=NOW,
                last_seen_at=NOW,
            )
        )
        s.commit()
        assert movie.id == 1
    return db


def test_cli_export_then_apply(url, tmp_path, capsys):
    out = tmp_path / "data" / "r.csv"
    assert cli.main(["kinopoisk-review", "export", "--database-url", url, "--out", str(out)]) == 0
    assert "cases exported: 1" in capsys.readouterr().out
    rows = read_csv(out)
    rows[0]["decision"] = "movie:1"
    with out.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    assert cli.main(["kinopoisk-review", "apply", "--database-url", url, "--file", str(out)]) == 0
    assert "applied: 1, skipped: 0, errors: 0" in capsys.readouterr().out
    with Session(make_engine(url)) as s:
        assert kp_rating(s, 1) == (6.5, 321)


def test_cli_apply_reports_row_errors_and_exits_1(url, tmp_path, capsys):
    path = tmp_path / "r.csv"
    path.write_text("kp_id,decision\n2,movie:99\n", encoding="utf-8")
    assert cli.main(["kinopoisk-review", "apply", "--database-url", url, "--file", str(path)]) == 1
    captured = capsys.readouterr()
    assert "line 2:" in captured.err and "errors: 1" in captured.out


def test_cli_apply_missing_file_is_exit_2(url, tmp_path, capsys):
    args = ["kinopoisk-review", "apply", "--database-url", url, "--file", str(tmp_path / "no.csv")]
    assert cli.main(args) == 2
    assert "cannot read" in capsys.readouterr().err


def test_cli_sync_summary_has_a_separate_duplicates_line(url, tmp_path, monkeypatch, capsys):
    class Client:
        def __init__(self, delay=4.0, **kwargs):
            pass

        def check_robots(self):
            pass

        def fetch_page(self, page):
            return [item(2, title="Рядом", year=2001)] if page == 1 else []

    with Session(make_engine(url)) as s:
        s.add(MovieExternalId(source="kinopoisk", external_id="50", movie_id=1))
        s.commit()
    monkeypatch.setattr(cli, "KinopoiskClient", Client)
    monkeypatch.setattr(cli, "WIKIDATA_PATH", tmp_path / "none.csv")
    monkeypatch.setenv("KINOPOISK_SYNC", "on")
    code = cli.main(["sync-kinopoisk-ratings", "--database-url", url, "--max-pages", "1"])
    assert code == 0
    assert "\nduplicates (movie already has another kp_id, rating not overwritten): 1" in (
        capsys.readouterr().out
    )


def test_cli_sync_summary_shows_matches_per_step(url, tmp_path, monkeypatch, capsys):
    class Client:
        def __init__(self, delay=4.0, **kwargs):
            pass

        def check_robots(self):
            pass

        def fetch_page(self, page):
            return [item(2, title="Рядом", year=2000)] if page == 1 else []

    monkeypatch.setattr(cli, "KinopoiskClient", Client)
    monkeypatch.setattr(cli, "WIKIDATA_PATH", tmp_path / "none.csv")
    monkeypatch.setenv("KINOPOISK_SYNC", "on")
    args = ["sync-kinopoisk-ratings", "--database-url", url, "--max-pages", "1", "--dry-run"]
    assert cli.main(args) == 0
    out = capsys.readouterr().out
    assert (
        "matched per step: by stored kp_id: 0, by Wikidata: 0, by original title and year: 0" in out
    )
    assert "by original title, year ±1: 0, by Russian title and title_ru: 0" in out


def test_duplicate_peer_listed_earlier_is_refreshed_not_inserted_again(session):
    # Prod 2026-12-17: a third kp id of a movie whose peer row exists from an earlier page or
    # run, but not on the current page, raised UniqueViolation on kinopoisk_review.
    movie = add_movie(session, kp=10)
    sync(session, [item(11, 3.0, 40)])
    outcome = sync(session, [item(12, 4.0, 50)], restart=True)
    assert outcome.exit_code == 0
    assert {r.kp_id for r in session.scalars(select(KinopoiskReview))} == {10, 11, 12}
    assert (case(session, 10).kind, case(session, 10).candidates) == ("duplicate", str(movie.id))
