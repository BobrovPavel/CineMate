from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.db.kinopoisk_sync import sync_kinopoisk_ratings
from cinemate.db.models import (
    ExternalRating,
    KinopoiskReview,
    KinopoiskSyncRun,
    Movie,
    MovieExternalId,
)
from cinemate.db.session import create_all, make_engine
from cinemate.kinopoisk import KinopoiskStop, KpItem
from cinemate.wikidata import WikidataEntry

NOW = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)


def item(kp, rating=7.5, votes=1000, title="Название", original=None, year=2000, kind="movie"):
    return KpItem(kp, kind, title, original, year, rating, votes if rating is not None else None)


class FakeClient:
    """Pages by number; an exception in ``pages`` is raised when that page is asked for."""

    def __init__(self, pages):
        self.pages = pages
        self.asked: list[int] = []

    def fetch_page(self, page):
        self.asked.append(page)
        result = self.pages[page]
        if isinstance(result, Exception):
            raise result
        return result


@pytest.fixture
def session():
    engine = make_engine("sqlite://")
    create_all(engine)
    with Session(engine) as s:
        yield s


def add_movie(session, title="Название", original=None, year=2000, tmdb=None, kp=None, **kw):
    movie = Movie(
        title=title,
        original_title=original,
        year=year,
        tmdb_type=tmdb[0] if tmdb else kw.pop("tmdb_type", "movie"),
        tmdb_id=tmdb[1] if tmdb else None,
        title_ru=kw.get("title_ru"),
        runtime=kw.get("runtime"),
    )
    session.add(movie)
    session.flush()
    if kp is not None:
        session.add(MovieExternalId(source="kinopoisk", external_id=str(kp), movie_id=movie.id))
    session.commit()
    return movie


def ratings(session):
    return {
        r.movie_id: (r.value, r.votes)
        for r in session.scalars(select(ExternalRating).where(ExternalRating.source == "kinopoisk"))
    }


def run_sync(session, client, **kw):
    kw.setdefault("now", lambda: NOW)
    return sync_kinopoisk_ratings(session, client, **kw)


def only_run(session) -> KinopoiskSyncRun:
    return session.scalars(select(KinopoiskSyncRun)).one()


def naive(moment):
    """SQLite gives datetimes back without a zone."""
    return moment.replace(tzinfo=None)


def runs(session):
    return session.scalars(select(KinopoiskSyncRun).order_by(KinopoiskSyncRun.id)).all()


# ---------------------------------------------------------------- matching


def test_match_by_stored_kinopoisk_id(session):
    movie = add_movie(session, kp=10)
    client = FakeClient({1: [item(10, 8.9, 3_012_860)], 2: [item(99, None)] * 1})
    outcome = run_sync(session, client, max_pages=1)
    assert outcome.exit_code == 0
    assert ratings(session) == {movie.id: (8.9, 3_012_860)}
    run = only_run(session)
    assert (run.matched, run.updated, run.unmatched) == (1, 1, 0)


def test_match_by_wikidata_pair_adds_the_link(session):
    movie = add_movie(session, title="Другое", year=1990, tmdb=("tv", 55))
    wikidata = {10: WikidataEntry("tv", 55, None)}
    client = FakeClient({1: [item(10, 8.0, 500, title="Не то", year=2010)]})
    run_sync(session, client, max_pages=1, wikidata=wikidata)
    assert ratings(session) == {movie.id: (8.0, 500)}
    link = session.get(MovieExternalId, ("kinopoisk", "10"))
    assert link is not None and link.movie_id == movie.id


def test_match_by_original_title_year_and_type(session):
    movie = add_movie(session, title="Зелёная миля", original="The Green Mile!", year=1999)
    add_movie(session, title="The Green Mile", year=1999, tmdb_type="tv")  # other type
    add_movie(session, title="The Green Mile", year=2000)  # other year
    client = FakeClient(
        {1: [item(435, 9.1, 100, title="Зеленая миля", original="the green mile", year=1999)]}
    )
    run_sync(session, client, max_pages=1)
    assert ratings(session) == {movie.id: (9.1, 100)}
    assert session.get(MovieExternalId, ("kinopoisk", "435")).movie_id == movie.id


def test_match_by_russian_title_when_there_is_no_original(session):
    movie = add_movie(session, title="Джентльмены удачи", year=1971)
    run_sync(
        session,
        FakeClient({1: [item(44386, 8.6, 5, title="Джентльмены удачи", year=1971)]}),
        max_pages=1,
    )
    assert list(ratings(session)) == [movie.id]


def test_the_original_title_is_used_instead_of_the_russian_one(session):
    add_movie(session, title="Русское", year=2000)  # matches only the Russian title
    client = FakeClient({1: [item(1, title="Русское", original="Other", year=2000)]})
    run_sync(session, client, max_pages=1)
    assert ratings(session) == {} and only_run(session).unmatched == 1


def test_two_candidates_are_ambiguous_and_nothing_is_written(session):
    add_movie(session, title="Dup", year=2001)
    add_movie(session, title="Dup", original="Dup", year=2001)
    run_sync(session, FakeClient({1: [item(1, original="Dup", year=2001)]}), max_pages=1)
    run = only_run(session)
    assert (run.ambiguous, run.matched) == (1, 0) and ratings(session) == {}
    assert session.get(MovieExternalId, ("kinopoisk", "1")) is None


def test_unmatched_is_only_counted_and_no_movie_is_created(session):
    run_sync(session, FakeClient({1: [item(1, original="Nobody", year=2001)]}), max_pages=1)
    assert only_run(session).unmatched == 1
    assert session.scalars(select(Movie)).all() == []


def test_year_missing_cannot_match_by_title(session):
    add_movie(session, title="X", year=2001)
    run_sync(session, FakeClient({1: [item(1, title="X", year=None)]}), max_pages=1)
    assert only_run(session).unmatched == 1


def test_id_taken_by_another_movie_is_a_conflict_and_not_rebound(session):
    owner = add_movie(session, title="Owner", year=1980)
    session.add(MovieExternalId(source="ratings_csv", external_id="10", movie_id=owner.id))
    other = add_movie(session, title="Other", year=2000, tmdb=("movie", 7))
    session.commit()
    wikidata = {10: WikidataEntry("movie", 7, None)}
    run_sync(session, FakeClient({1: [item(10)]}), max_pages=1, wikidata=wikidata)
    run = only_run(session)
    assert (run.conflicts, run.matched) == (1, 0) and ratings(session) == {}
    assert session.get(MovieExternalId, ("kinopoisk", "10")) is None
    assert other.id != owner.id


def test_first_step_wins_over_wikidata(session):
    by_id = add_movie(session, title="A", year=1990, kp=10)
    add_movie(session, title="B", year=1991, tmdb=("movie", 7))
    client = FakeClient({1: [item(10, 6.0, 1)]})
    run_sync(session, client, max_pages=1, wikidata={10: WikidataEntry("movie", 7, None)})
    assert list(ratings(session)) == [by_id.id]


def test_without_rating_is_counted_and_skipped(session):
    add_movie(session, kp=10)
    run_sync(session, FakeClient({1: [item(10, None), item(11, 7.0, title="Иное")]}), max_pages=1)
    run = only_run(session)
    assert (run.seen, run.without_rating, run.unmatched) == (2, 1, 1)
    assert ratings(session) == {}


def test_repeated_run_does_not_touch_unchanged_ratings(session):
    movie = add_movie(session, kp=10)
    page = {1: [item(10, 8.0, 100)]}
    run_sync(session, FakeClient(page), max_pages=1)
    first = session.get(ExternalRating, (movie.id, "kinopoisk")).updated_at
    run_sync(session, FakeClient(page), max_pages=1, restart=True)
    assert session.get(ExternalRating, (movie.id, "kinopoisk")).updated_at == first
    assert runs(session)[1].updated == 0
    run_sync(session, FakeClient({1: [item(10, 8.1, 101)]}), max_pages=1, restart=True)
    assert ratings(session) == {movie.id: (8.1, 101)}


# ---------------------------------------------------------------- runs


def pages_with(n, rated=True):
    return {p: [item(1000 + p, 7.0 if rated else None)] for p in range(1, n + 1)}


def test_run_finishes_after_five_pages_without_ratings(session):
    pages = {1: [item(1)], **{p: [item(p, None)] for p in range(2, 12)}}
    client = FakeClient(pages)
    outcome = run_sync(session, client)
    assert outcome.exit_code == 0
    assert client.asked == [1, 2, 3, 4, 5, 6]  # page 1 rated, then 5 empty pages
    run = only_run(session)
    assert (run.status, run.last_page, run.pages, run.finished_at) == ("done", 6, 6, naive(NOW))


def test_a_rated_page_resets_the_empty_streak(session):
    pages = {p: [item(p, None)] for p in range(1, 20)}
    pages[4] = [item(4, 5.0)]
    client = FakeClient(pages)
    run_sync(session, client)
    assert client.asked == list(range(1, 10))  # empty 1-3, rated 4, empty 5-9


def test_max_pages_limits_the_run(session):
    client = FakeClient(pages_with(10))
    outcome = run_sync(session, client, max_pages=3)
    assert client.asked == [1, 2, 3] and outcome.exit_code == 0
    assert only_run(session).status == "done"


def test_commit_after_every_page(tmp_path):
    engine = make_engine(f"sqlite:///{tmp_path / 'kp.db'}")
    create_all(engine)
    reader = make_engine(
        f"sqlite:///{tmp_path / 'kp.db'}"
    )  # another connection: committed rows only
    with Session(engine) as writer:
        add_movie(writer, kp=1001)
        add_movie(writer, title="Z", year=1, kp=1002)
        in_db = []

        class Spy(FakeClient):
            def fetch_page(self, page):
                with Session(reader) as other:
                    in_db.append((page, len(ratings(other))))
                return super().fetch_page(page)

        run_sync(writer, Spy(pages_with(2)), max_pages=2)
    assert in_db == [(1, 0), (2, 1)]  # page 1 was committed before page 2 was asked


def test_captcha_stops_the_run_and_the_next_one_continues_from_that_page(session):
    stop = KinopoiskStop(3, "Кинопоиск показывает капчу, прогон остановлен на странице 3")
    pages = {**pages_with(2), 3: stop}
    outcome = run_sync(session, FakeClient(pages))
    assert outcome.exit_code == 3 and "капчу" in outcome.message
    run = only_run(session)
    assert (run.status, run.last_page, run.error) == ("stopped", 2, stop.message)

    later = {**pages_with(4), 3: [item(1003)]}
    client = FakeClient(later)
    outcome = run_sync(session, client, now=lambda: NOW + timedelta(hours=1), max_pages=4)
    assert client.asked == [3, 4] and outcome.resumed
    run = only_run(session)
    assert (run.status, run.pages, run.last_page, run.error, run.finished_at) == (
        "done",
        4,
        4,
        None,
        naive(NOW + timedelta(hours=1)),
    )


def test_layout_change_marks_the_run_failed_and_it_is_not_continued(session):
    pages = {**pages_with(1), 2: KinopoiskStop(4, "no cards")}
    outcome = run_sync(session, FakeClient(pages))
    assert outcome.exit_code == 4
    assert only_run(session).status == "failed"
    client = FakeClient(pages_with(1))
    run_sync(session, client, max_pages=1)
    assert client.asked == [1] and len(runs(session)) == 2


def test_abandoned_running_run_counts_as_unfinished(session):
    session.add(
        KinopoiskSyncRun(
            started_at=NOW - timedelta(hours=2), status="running", last_page=5, pages=5
        )
    )
    session.commit()
    client = FakeClient(pages_with(8))
    outcome = run_sync(session, client, max_pages=8)
    assert outcome.resumed and client.asked == [6, 7, 8]
    assert len(runs(session)) == 1


def test_abandoned_old_running_run_is_stopped_and_a_new_run_starts(session):
    session.add(
        KinopoiskSyncRun(started_at=NOW - timedelta(days=2), status="running", last_page=5, pages=5)
    )
    session.commit()
    client = FakeClient(pages_with(3))
    outcome = run_sync(session, client, max_pages=3)
    assert not outcome.resumed and client.asked == [1, 2, 3]
    old, new = runs(session)
    assert old.status == "stopped" and old.error and old.finished_at == naive(NOW)
    assert new.status == "done"


def test_normal_run_after_a_day_starts_over_and_leaves_the_old_one_stopped(session):
    session.add(
        KinopoiskSyncRun(
            started_at=NOW - timedelta(hours=24), status="stopped", last_page=9, pages=9
        )
    )
    session.commit()
    client = FakeClient(pages_with(2))
    run_sync(session, client, max_pages=2)
    assert client.asked == [1, 2]
    assert [r.status for r in runs(session)] == ["stopped", "done"]


def test_normal_run_within_a_day_continues(session):
    session.add(
        KinopoiskSyncRun(
            started_at=NOW - timedelta(hours=23), status="stopped", last_page=9, pages=9
        )
    )
    session.commit()
    client = FakeClient(pages_with(12))
    run_sync(session, client, max_pages=12)
    assert client.asked == [10, 11, 12]


def test_a_finished_run_is_never_continued(session):
    session.add(KinopoiskSyncRun(started_at=NOW - timedelta(hours=1), status="done", last_page=9))
    session.commit()
    client = FakeClient(pages_with(2))
    run_sync(session, client, max_pages=2)
    assert client.asked == [1, 2]


def test_restart_always_begins_a_new_run(session):
    session.add(
        KinopoiskSyncRun(
            started_at=NOW - timedelta(hours=1), status="stopped", last_page=9, pages=9
        )
    )
    session.commit()
    client = FakeClient(pages_with(2))
    run_sync(session, client, max_pages=2, restart=True)
    assert client.asked == [1, 2] and len(runs(session)) == 2


def test_resume_only_continues_within_seven_days(session):
    started = NOW - timedelta(days=6)
    session.add(KinopoiskSyncRun(started_at=started, status="stopped", last_page=3, pages=3))
    session.commit()
    client = FakeClient(pages_with(5))
    outcome = run_sync(session, client, resume_only=True, max_pages=5)
    assert client.asked == [4, 5] and outcome.exit_code == 0


def test_resume_only_without_an_unfinished_run_asks_for_nothing(session):
    client = FakeClient(pages_with(3))
    outcome = run_sync(session, client, resume_only=True)
    assert (outcome.exit_code, outcome.message, outcome.run) == (
        0,
        "незавершённого прогона нет",
        None,
    )
    assert client.asked == [] and runs(session) == []


def test_resume_only_ignores_a_run_older_than_seven_days(session):
    session.add(
        KinopoiskSyncRun(started_at=NOW - timedelta(days=8), status="stopped", last_page=3, pages=3)
    )
    session.commit()
    client = FakeClient(pages_with(3))
    outcome = run_sync(session, client, resume_only=True)
    assert outcome.message == "незавершённого прогона нет" and client.asked == []
    assert runs(session)[0].status == "stopped"


def test_dry_run_writes_nothing_not_even_the_log(session):
    movie = add_movie(session, title="Dry", original="Dry", year=2001)
    client = FakeClient({1: [item(1, original="Dry", year=2001), item(2, None)]})
    outcome = run_sync(session, client, dry_run=True, max_pages=1)
    session.rollback()
    assert outcome.exit_code == 0 and outcome.run.matched == 1 and outcome.run.without_rating == 1
    assert runs(session) == [] and ratings(session) == {}
    assert session.get(MovieExternalId, ("kinopoisk", "1")) is None
    assert movie.id


def test_dry_run_does_not_stop_a_running_run(session):
    session.add(
        KinopoiskSyncRun(
            started_at=NOW - timedelta(hours=1), status="running", last_page=2, pages=2
        )
    )
    session.commit()
    client = FakeClient(pages_with(5))
    run_sync(session, client, dry_run=True, max_pages=3)
    assert client.asked == [3, 4, 5]
    assert runs(session)[0].status == "running" and runs(session)[0].last_page == 2


def test_unexpected_error_marks_the_run_failed_and_is_raised(session):
    client = FakeClient({1: RuntimeError("boom")})
    with pytest.raises(RuntimeError):
        run_sync(session, client)
    run = only_run(session)
    assert run.status == "failed" and "boom" in run.error


def test_progress_is_reported_after_each_page(session):
    seen = []
    run_sync(
        session, FakeClient(pages_with(3)), max_pages=3, progress=lambda r: seen.append(r.last_page)
    )
    assert seen == [1, 2, 3]


# ---------------------------------------------------------------- title steps (#470)


def kp_link(session, kp):
    link = session.get(MovieExternalId, ("kinopoisk", str(kp)))
    return link.movie_id if link else None


def test_russian_title_when_kinopoisk_original_is_latin_and_ours_is_not(session):
    movie = add_movie(
        session,
        title="よふかしのうた",
        original="よふかしのうた",
        year=2022,
        title_ru="Песнь ночных сов",
    )
    card = item(1, 8.0, 900, title="Песнь ночных сов", original="Yofukashi no uta", year=2022)
    outcome = run_sync(session, FakeClient({1: [card]}), max_pages=1)
    assert ratings(session) == {movie.id: (8.0, 900)}
    assert outcome.steps["title_ru"] == 1


def test_russian_title_without_kinopoisk_original_uses_title_ru(session):
    movie = add_movie(session, title="Foreign", original="Foreign", year=2020, title_ru="Мой фильм")
    run_sync(session, FakeClient({1: [item(1, title="Мой фильм", year=2020)]}), max_pages=1)
    assert kp_link(session, 1) == movie.id


def test_originals_in_one_script_that_differ_are_different_movies(session):
    add_movie(session, title="Туысқан", original="Туысқан", year=2020, title_ru="Родня")
    card = item(1, title="Родня", original="Родня", year=2020)
    outcome = run_sync(session, FakeClient({1: [card]}), max_pages=1)
    assert outcome.run.unmatched == 1 and kp_link(session, 1) is None


def test_russian_title_step_needs_the_same_year_and_type(session):
    add_movie(session, title="日本", original="日本", year=2021, title_ru="Название")
    add_movie(
        session, title="日本", original="日本", year=2020, title_ru="Название", tmdb_type="tv"
    )
    card = item(1, title="Название", original="Nihon", year=2020)
    assert run_sync(session, FakeClient({1: [card]}), max_pages=1).run.unmatched == 1


def test_year_off_by_one_matches_the_original_title(session):
    movie = add_movie(session, title="Нахимовцы", original="Nakhimovtsy", year=2022)
    card = item(1, title="Нахимовцы", original="Nakhimovtsy", year=2021)
    outcome = run_sync(session, FakeClient({1: [card]}), max_pages=1)
    assert kp_link(session, 1) == movie.id and outcome.steps["title_year"] == 1


def test_exact_year_wins_over_year_off_by_one(session):
    exact = add_movie(session, title="Дубль", original="Twin", year=2000)
    add_movie(session, title="Дубль", original="Twin", year=2001, tmdb=("movie", 7))
    run_sync(session, FakeClient({1: [item(1, original="Twin", year=2000)]}), max_pages=1)
    assert kp_link(session, 1) == exact.id


def test_two_candidates_a_year_off_are_ambiguous(session):
    add_movie(session, title="Дубль", original="Twin", year=1999, tmdb=("movie", 1))
    add_movie(session, title="Дубль", original="Twin", year=2001, tmdb=("movie", 2))
    outcome = run_sync(session, FakeClient({1: [item(1, original="Twin", year=2000)]}), max_pages=1)
    assert outcome.run.ambiguous == 1 and kp_link(session, 1) is None


def test_short_film_is_not_taken_by_a_year_off_by_one(session):
    add_movie(session, title="Заложница", original="Blunt", year=2011, runtime=13)
    card = item(1, title="Заложница", original="Blunt", year=2010)
    outcome = run_sync(session, FakeClient({1: [card]}), max_pages=1)
    assert outcome.run.unmatched == 1 and kp_link(session, 1) is None
    review = session.get(KinopoiskReview, 1)
    assert review.kind == "unmatched"  # the review export still lists it as a year hint


def test_short_film_with_the_exact_year_matches(session):
    movie = add_movie(session, title="Короткий", original="Short", year=2010, runtime=13)
    run_sync(session, FakeClient({1: [item(1, original="Short", year=2010)]}), max_pages=1)
    assert kp_link(session, 1) == movie.id


def test_yo_and_e_are_the_same_letter(session):
    movie = add_movie(session, title="Звёзды в Африке", year=2015)
    run_sync(session, FakeClient({1: [item(1, title="Звезды в Африке", year=2015)]}), max_pages=1)
    assert kp_link(session, 1) == movie.id


def test_dotless_i_and_diacritics_are_ignored_but_y_breve_stays(session):
    movie = add_movie(session, title="X", original="Işık Café", year=2000)
    add_movie(session, title="Y", original="Тайна", year=2001, tmdb=("movie", 9))
    cards = [
        item(1, original="ısık cafe", year=2000),
        item(2, original="Таина", year=2001),
    ]
    outcome = run_sync(session, FakeClient({1: cards}), max_pages=1)
    assert kp_link(session, 1) == movie.id
    assert kp_link(session, 2) is None and outcome.run.unmatched == 1


def test_wikidata_for_another_kp_id_blocks_the_title_match(session):
    movie = add_movie(session, title="Мулан", original="Mulan", year=2020, tmdb=("movie", 5))
    wikidata = {200: WikidataEntry("movie", 5, None)}
    wrong = item(100, 5.6, 956, title="Мулан", original="Mulan", year=2020)
    outcome = run_sync(session, FakeClient({1: [wrong]}), max_pages=1, wikidata=wikidata)
    assert outcome.run.unmatched == 1 and kp_link(session, 100) is None and ratings(session) == {}
    assert movie.id


def test_wikidata_replaces_a_title_link_and_its_rating(session):
    movie = add_movie(session, title="Мулан", original="Mulan", year=2020, tmdb=("movie", 5))
    # the wrong card took the place before Wikidata was known
    run_sync(
        session,
        FakeClient({1: [item(100, 5.6, 956, title="Мулан", original="Mulan", year=2020)]}),
        max_pages=1,
    )
    assert kp_link(session, 100) == movie.id
    wikidata = {200: WikidataEntry("movie", 5, None)}
    right = item(200, 6.5, 160000, title="Мулан", original="Mulan", year=2020)
    outcome = run_sync(
        session, FakeClient({1: [right]}), max_pages=1, restart=True, wikidata=wikidata
    )
    assert kp_link(session, 200) == movie.id and kp_link(session, 100) is None
    assert ratings(session) == {movie.id: (6.5, 160000)}
    assert outcome.run.duplicates == 0 and outcome.steps["wikidata"] == 1


def test_replacement_wins_even_if_the_wrong_card_has_more_votes_on_the_page(session):
    movie = add_movie(session, title="Мулан", original="Mulan", year=2020, tmdb=("movie", 5))
    add_kp = MovieExternalId(source="kinopoisk", external_id="100", movie_id=movie.id)
    session.add(add_kp)
    session.commit()
    wikidata = {200: WikidataEntry("movie", 5, None)}
    page = [item(200, 6.5, 10, title="Мулан", original="Mulan", year=2020)]
    run_sync(session, FakeClient({1: page}), max_pages=1, wikidata=wikidata)
    assert ratings(session) == {movie.id: (6.5, 10)}


def test_wikidata_does_not_replace_a_link_decided_by_hand(session):
    movie = add_movie(
        session, title="Мулан", original="Mulan", year=2020, tmdb=("movie", 5), kp=100
    )
    session.add(
        KinopoiskReview(
            kp_id=100, kind="duplicate", first_seen_at=NOW, last_seen_at=NOW, decision="movie:1"
        )
    )
    session.commit()
    wikidata = {200: WikidataEntry("movie", 5, None)}
    right = item(200, 6.5, 100, title="Мулан", original="Mulan", year=2020)
    outcome = run_sync(session, FakeClient({1: [right]}), max_pages=1, wikidata=wikidata)
    assert kp_link(session, 100) == movie.id and kp_link(session, 200) is None
    assert outcome.run.duplicates == 1


def test_wikidata_does_not_replace_a_link_wikidata_confirms(session):
    movie = add_movie(session, title="Мулан", year=2020, tmdb=("movie", 5), kp=100)
    wikidata = {100: WikidataEntry("movie", 5, None), 200: WikidataEntry("movie", 5, None)}
    right = item(200, 6.5, 100, title="Мулан", year=2020)
    outcome = run_sync(session, FakeClient({1: [right]}), max_pages=1, wikidata=wikidata)
    assert kp_link(session, 100) == movie.id and outcome.run.duplicates == 1


def test_second_run_changes_nothing(session):
    add_movie(session, title="Нахимовцы", original="Nakhimovtsy", year=2022)
    add_movie(session, title="よる", original="よる", year=2022, title_ru="Ночь", tmdb=("movie", 3))
    movie = add_movie(
        session, title="Мулан", original="Mulan", year=2020, tmdb=("movie", 5), kp=100
    )
    wikidata = {200: WikidataEntry("movie", 5, None)}
    cards = [
        item(200, 6.5, 500, title="Мулан", original="Mulan", year=2020),
        item(1, 7.0, 400, title="Нахимовцы", original="Nakhimovtsy", year=2021),
        item(2, 8.0, 300, title="Ночь", original="Yoru", year=2022),
        item(100, 5.6, 50, title="Мулан", original="Mulan", year=2020),
    ]
    run_sync(session, FakeClient({1: cards}), max_pages=1, restart=True, wikidata=wikidata)

    def state():
        links = {
            (link.external_id, link.movie_id) for link in session.scalars(select(MovieExternalId))
        }
        return links, ratings(session)

    first = state()
    run_sync(session, FakeClient({1: cards}), max_pages=1, restart=True, wikidata=wikidata)
    assert state() == first
    assert kp_link(session, 200) == movie.id and kp_link(session, 100) is None


def test_dry_run_reports_steps_and_writes_nothing(session):
    movie = add_movie(session, title="Нахимовцы", original="Nakhimovtsy", year=2022)
    card = item(1, title="Нахимовцы", original="Nakhimovtsy", year=2021)
    outcome = run_sync(session, FakeClient({1: [card]}), max_pages=1, dry_run=True)
    session.rollback()
    assert outcome.steps["title_year"] == 1
    assert kp_link(session, 1) is None and ratings(session) == {} and runs(session) == []
    assert movie.id


def test_dry_run_does_not_replace_a_link(session):
    movie = add_movie(
        session, title="Мулан", original="Mulan", year=2020, tmdb=("movie", 5), kp=100
    )
    wikidata = {200: WikidataEntry("movie", 5, None)}
    right = item(200, 6.5, 100, title="Мулан", original="Mulan", year=2020)
    run_sync(session, FakeClient({1: [right]}), max_pages=1, dry_run=True, wikidata=wikidata)
    session.rollback()
    assert kp_link(session, 100) == movie.id and kp_link(session, 200) is None
