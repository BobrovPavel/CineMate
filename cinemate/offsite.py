"""Off-server copies of the database dumps: upload an encrypted dump to S3-compatible storage
(Cloudflare R2) and rotate the copies there (used by deploy/backup.sh)."""

import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any

OFFSITE_PATTERN = re.compile(r"^cinemate-(\d{4})(\d{2})(\d{2})\.dump\.age$")
SUNDAY = 6  # date.weekday()

ENV_ENDPOINT = "BACKUP_S3_ENDPOINT"
ENV_BUCKET = "BACKUP_S3_BUCKET"
ENV_ACCESS_KEY = "BACKUP_S3_ACCESS_KEY_ID"
ENV_SECRET_KEY = "BACKUP_S3_SECRET_ACCESS_KEY"
ENV_RECIPIENT = "BACKUP_AGE_RECIPIENT"
OFFSITE_ENV = (ENV_ENDPOINT, ENV_BUCKET, ENV_ACCESS_KEY, ENV_SECRET_KEY, ENV_RECIPIENT)


class OffsiteError(Exception):
    """Upload or rotation failed; the message never contains keys."""


@dataclass(frozen=True)
class OffsiteConfig:
    endpoint: str
    bucket: str
    access_key_id: str
    secret_access_key: str

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> "OffsiteConfig":
        env = os.environ if env is None else env
        missing = [name for name in OFFSITE_ENV if not env.get(name, "").strip()]
        if missing:
            raise OffsiteError("missing settings: " + ", ".join(missing))
        return cls(
            endpoint=env[ENV_ENDPOINT].strip(),
            bucket=env[ENV_BUCKET].strip(),
            access_key_id=env[ENV_ACCESS_KEY].strip(),
            secret_access_key=env[ENV_SECRET_KEY].strip(),
        )


def offsite_day(name: str) -> date | None:
    match = OFFSITE_PATTERN.match(name)
    if match is None:
        return None
    try:
        return date(*(int(part) for part in match.groups()))
    except ValueError:
        return None


def select_offsite_keep(
    dates: list[date], keep_daily: int = 7, keep_weekly: int = 4, keep_monthly: int = 3
) -> set[date]:
    """Newest ``keep_daily`` dates, newest ``keep_weekly`` Sundays and the newest date of each of
    the ``keep_monthly`` newest months."""
    newest_first = sorted(set(dates), reverse=True)
    keep = set(newest_first[:keep_daily])
    keep.update([d for d in newest_first if d.weekday() == SUNDAY][:keep_weekly])
    newest_per_month: dict[tuple[int, int], date] = {}
    for d in newest_first:
        newest_per_month.setdefault((d.year, d.month), d)
    keep.update(list(newest_per_month.values())[:keep_monthly])
    return keep


def make_client(config: OffsiteConfig) -> Any:
    try:
        import boto3
    except ImportError:
        raise OffsiteError("boto3 is not installed (pip install '.[offsite]')") from None
    return boto3.client(
        "s3",
        endpoint_url=config.endpoint,
        aws_access_key_id=config.access_key_id,
        aws_secret_access_key=config.secret_access_key,
        region_name="auto",
    )


def _list_names(client: Any, bucket: str) -> list[str]:
    names = []
    token = None
    while True:
        kwargs: dict[str, Any] = {"Bucket": bucket}
        if token:
            kwargs["ContinuationToken"] = token
        page = client.list_objects_v2(**kwargs)
        names.extend(item["Key"] for item in page.get("Contents", []))
        if not page.get("IsTruncated"):
            return names
        token = page["NextContinuationToken"]


def upload_and_rotate(
    path: Path,
    client: Any,
    bucket: str,
    keep_daily: int = 7,
    keep_weekly: int = 4,
    keep_monthly: int = 3,
) -> list[str]:
    """Upload the encrypted dump ``path`` (``cinemate-YYYYMMDD.dump.age``), then delete the
    objects outside the retention set. Rotation only runs after a successful upload and touches
    only objects with the dump naming. Returns the deleted keys."""
    if offsite_day(path.name) is None:
        raise OffsiteError(f"unexpected file name {path.name}, want cinemate-YYYYMMDD.dump.age")
    try:
        client.upload_file(str(path), bucket, path.name)
        found = {offsite_day(n): n for n in _list_names(client, bucket) if offsite_day(n)}
        keep = select_offsite_keep(list(found), keep_daily, keep_weekly, keep_monthly)
        removed = [name for day, name in sorted(found.items()) if day not in keep]
        for name in removed:
            client.delete_object(Bucket=bucket, Key=name)
    except OffsiteError:
        raise
    except Exception as exc:  # botocore errors; their text has no credentials
        raise OffsiteError(f"{type(exc).__name__}: {exc}") from None
    return removed
