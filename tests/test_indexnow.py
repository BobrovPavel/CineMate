import json

import pytest

from cinemate.indexnow import MAX_URLS, IndexNowError, submit_urls

KEY = "abcdef0123456789"
SITE = "https://mycinemate.com"


def _recorder(status=200):
    calls = []

    def post(url, body):
        calls.append((url, json.loads(body)))
        return status

    return calls, post


def test_sends_host_key_and_urls():
    calls, post = _recorder()
    sent = submit_urls([f"{SITE}/", f"{SITE}/ru", f"{SITE}/"], KEY, SITE, post=post)
    assert sent == 2
    ((_, body),) = calls
    assert body["host"] == "mycinemate.com"
    assert body["keyLocation"] == f"{SITE}/indexnow/{KEY}.txt"
    assert body["urlList"] == [f"{SITE}/", f"{SITE}/ru"]


def test_splits_large_batches():
    calls, post = _recorder()
    urls = [f"{SITE}/movies/{i}" for i in range(MAX_URLS + 1)]
    assert submit_urls(urls, KEY, SITE, post=post) == MAX_URLS + 1
    assert [len(c[1]["urlList"]) for c in calls] == [MAX_URLS, 1]


def test_rejects_bad_key_foreign_url_and_failure_without_leaking_key():
    _, post = _recorder()
    with pytest.raises(IndexNowError):
        submit_urls([SITE], "short", SITE, post=post)
    with pytest.raises(IndexNowError):
        submit_urls(["https://evil.test/x"], KEY, SITE, post=post)
    _, bad = _recorder(status=403)
    with pytest.raises(IndexNowError) as err:
        submit_urls([SITE], KEY, SITE, post=bad)
    assert KEY not in str(err.value)
