"""IndexNow (Yandex, Bing): tell search engines about changed addresses."""

import json
import re
import urllib.error
import urllib.request
from collections.abc import Callable, Iterable
from urllib.parse import urlsplit

ENDPOINT = "https://api.indexnow.org/indexnow"
MAX_URLS = 10000  # per request, protocol limit
TIMEOUT = 10.0
KEY_PATTERN = re.compile(r"[A-Za-z0-9-]{8,128}")

Post = Callable[[str, bytes], int]


class IndexNowError(Exception):
    """A request to IndexNow failed; the message never contains the key."""


def _post(url: str, body: bytes) -> int:
    request = urllib.request.Request(
        url, data=body, headers={"Content-Type": "application/json; charset=utf-8"}
    )
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT) as response:  # noqa: S310
            return response.status
    except urllib.error.HTTPError as exc:
        return exc.code
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise IndexNowError(f"IndexNow is unreachable: {type(exc).__name__}") from None


def submit_urls(
    urls: Iterable[str], key: str, site_url: str, post: Post = _post, endpoint: str = ENDPOINT
) -> int:
    """Send the addresses (all on `site_url`) to IndexNow; returns how many were sent.

    The key file is served at `<site_url>/indexnow/<key>.txt` by the frontend."""
    if not KEY_PATTERN.fullmatch(key):
        raise IndexNowError("INDEXNOW_KEY must be 8-128 letters, digits or dashes")
    site = urlsplit(site_url)
    if site.scheme not in ("http", "https") or not site.netloc:
        raise IndexNowError("the site address must look like https://example.com")
    origin = f"{site.scheme}://{site.netloc}"
    unique = list(dict.fromkeys(urls))
    foreign = [u for u in unique if urlsplit(u).netloc != site.netloc]
    if foreign:
        raise IndexNowError(f"address outside the site: {foreign[0]}")
    sent = 0
    for start in range(0, len(unique), MAX_URLS):
        chunk = unique[start : start + MAX_URLS]
        body = json.dumps(
            {
                "host": site.netloc,
                "key": key,
                "keyLocation": f"{origin}/indexnow/{key}.txt",
                "urlList": chunk,
            }
        ).encode()
        status = post(endpoint, body)
        if status not in (200, 202):
            raise IndexNowError(f"IndexNow answered with status {status}")
        sent += len(chunk)
    return sent
