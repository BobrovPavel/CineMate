"""Parsing of TMDB's ``watch/providers`` in ``fetch_details(watch=True)``."""

import json
from urllib.parse import parse_qs, urlparse

from cinemate.tmdb import TmdbClient


def _provider(pid, name="Svc", priority=5, logo="/l.png"):
    return {
        "provider_id": pid,
        "provider_name": name,
        "display_priority": priority,
        "logo_path": logo,
    }


def _fetch(payload, tmdb_type="movie", **kwargs):
    calls = []

    def http_get(url):
        calls.append(url)
        return 200, json.dumps(payload).encode()

    client = TmdbClient("k", http_get=http_get)
    return client.fetch_details(tmdb_type, 7, **kwargs), calls


def _movie(watch=None):
    data = {"title": "Film", "release_date": "2000-01-01"}
    if watch is not None:
        data["watch/providers"] = watch
    return data


def test_movie_with_all_kinds():
    watch = {
        "results": {
            "US": {
                "link": "https://www.themoviedb.org/movie/7/watch?locale=US",
                "flatrate": [_provider(8, "Netflix", 1), _provider(9, "Prime", 2)],
                "free": [_provider(300, "Pluto")],
                "ads": [_provider(15, "Hulu")],
                "rent": [_provider(2, "Apple TV", 3)],
                "buy": [_provider(2, "Apple TV", 3), _provider(3, "Play", 4)],
            }
        }
    }
    details, calls = _fetch(_movie(watch), watch=True)
    assert "watch/providers" in parse_qs(urlparse(calls[0]).query)["append_to_response"][0]
    assert details.watch.countries == {
        "US": {
            "subscription": [8, 9],
            "free": [300],
            "ads": [15],
            "rent": [2],
            "buy": [2, 3],
        }
    }
    names = {p.id: p.name for p in details.watch.providers}
    assert names == {8: "Netflix", 9: "Prime", 300: "Pluto", 15: "Hulu", 2: "Apple TV", 3: "Play"}


def test_series_is_parsed_the_same_way():
    watch = {"results": {"GB": {"flatrate": [_provider(8, "Netflix")]}}}
    details, calls = _fetch({"name": "Show", **_movie(watch)}, tmdb_type="tv", watch=True)
    assert "/tv/7" in calls[0]
    assert details.watch.countries == {"GB": {"subscription": [8]}}


def test_country_without_subscription_keeps_other_kinds():
    watch = {"results": {"DE": {"rent": [_provider(2)], "buy": [_provider(2)]}}}
    details, _ = _fetch(_movie(watch), watch=True)
    assert details.watch.countries == {"DE": {"rent": [2], "buy": [2]}}


def test_country_with_only_a_link_is_left_out():
    watch = {"results": {"FR": {"link": "https://x"}, "US": {"flatrate": [_provider(8)]}}}
    details, _ = _fetch(_movie(watch), watch=True)
    assert list(details.watch.countries) == ["US"]


def test_movie_without_data():
    for payload in (_movie(), _movie({}), _movie({"results": {}}), _movie({"results": None})):
        details, _ = _fetch(payload, watch=True)
        assert details.watch.countries == {}
        assert details.watch.providers == []


def test_unknown_kind_and_malformed_entries_are_dropped():
    watch = {
        "results": {
            "US": {
                "flatrate": [_provider(8), "junk", {"provider_id": "x", "provider_name": "N"}],
                "teleport": [_provider(99, "Future")],
            },
            "usa": {"flatrate": [_provider(1)]},
            "CA": "junk",
        }
    }
    details, _ = _fetch(_movie(watch), watch=True)
    assert details.watch.countries == {"US": {"subscription": [8]}}
    assert [p.id for p in details.watch.providers] == [8]


def test_repeated_service_counts_once_and_lowest_priority_wins():
    watch = {
        "results": {
            "US": {"flatrate": [_provider(8, "Netflix", 9), _provider(8, "Netflix", 9)]},
            "CA": {"flatrate": [_provider(8, "Netflix", 2)]},
        }
    }
    details, _ = _fetch(_movie(watch), watch=True)
    assert details.watch.countries["US"] == {"subscription": [8]}
    assert [p.display_priority for p in details.watch.providers] == [2]


def test_without_flag_nothing_is_asked_or_parsed():
    details, calls = _fetch(_movie({"results": {"US": {"flatrate": [_provider(8)]}}}))
    assert details.watch is None
    assert "watch" not in calls[0]


def _title_ru(payload, tmdb_type="movie"):
    return _fetch(payload, tmdb_type)[0].title_ru


def _translations(title):
    return {"translations": [{"iso_639_1": "ru", "data": {"title": title, "name": title}}]}


def test_russian_original_without_translation_uses_original_title():
    movie = {"title": "Loveless", "original_title": "Нелюбовь", "original_language": "ru"}
    assert _title_ru(movie) == "Нелюбовь"
    assert (
        _title_ru({"name": "Brigada", "original_name": "Бригада", "original_language": "ru"}, "tv")
        == "Бригада"
    )


def test_russian_original_with_translation_uses_translation():
    movie = {
        "title": "Fortress of War",
        "original_title": "Брестская крепость",
        "original_language": "ru",
        "translations": _translations("Брестская крепость (2010)"),
    }
    assert _title_ru(movie) == "Брестская крепость (2010)"


def test_foreign_original_without_translation_has_no_title_ru():
    movie = {"title": "The Film", "original_title": "Le film", "original_language": "fr"}
    assert _title_ru(movie) is None
