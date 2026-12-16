from datetime import date, timedelta

import pytest

from cinemate import cli
from cinemate.offsite import (
    OFFSITE_ENV,
    OffsiteConfig,
    OffsiteError,
    select_offsite_keep,
    upload_and_rotate,
)


class FakeS3:
    def __init__(self, keys=(), fail_upload=False):
        self.keys = set(keys)
        self.fail_upload = fail_upload
        self.calls = []

    def upload_file(self, filename, bucket, key):
        self.calls.append("upload")
        if self.fail_upload:
            raise RuntimeError("boom")
        self.keys.add(key)

    def list_objects_v2(self, **kwargs):
        self.calls.append("list")
        return {"Contents": [{"Key": k} for k in sorted(self.keys)], "IsTruncated": False}

    def delete_object(self, Bucket, Key):  # noqa: N803
        self.calls.append("delete")
        self.keys.discard(Key)


def _name(day):
    return f"cinemate-{day:%Y%m%d}.dump.age"


def test_keep_is_at_most_7_4_3():
    days = [date(2026, 12, 16) - timedelta(days=i) for i in range(400)]
    keep = select_offsite_keep(days)
    assert len(keep) <= 14
    assert set(days[:7]) <= keep
    assert date(2026, 12, 16) in keep
    assert date(2026, 11, 30) in keep  # newest of November
    assert date(2026, 10, 31) in keep  # newest of October
    assert date(2026, 9, 30) not in keep


def test_upload_then_rotate_keeps_right_copies(tmp_path):
    days = [date(2026, 12, 16) - timedelta(days=i) for i in range(60)]
    client = FakeS3(_name(d) for d in days[1:])
    client.keys.add("notes.txt")
    path = tmp_path / _name(days[0])
    path.write_bytes(b"x")
    removed = upload_and_rotate(path, client, "b")
    assert client.calls[0] == "upload"
    assert _name(days[0]) in client.keys and "notes.txt" in client.keys
    dumps = [k for k in client.keys if k != "notes.txt"]
    assert len(dumps) <= 14
    assert set(removed).isdisjoint(client.keys)


def test_failed_upload_does_not_rotate(tmp_path):
    client = FakeS3([_name(date(2026, 1, 1))], fail_upload=True)
    path = tmp_path / _name(date(2026, 12, 16))
    path.write_bytes(b"x")
    with pytest.raises(OffsiteError, match="boom"):
        upload_and_rotate(path, client, "b")
    assert client.calls == ["upload"]
    assert client.keys == {_name(date(2026, 1, 1))}


def test_rejects_unexpected_name(tmp_path):
    path = tmp_path / "other.dump"
    path.write_bytes(b"x")
    with pytest.raises(OffsiteError):
        upload_and_rotate(path, FakeS3(), "b")


def test_config_from_env_lists_missing_names_not_values():
    env = {"BACKUP_S3_BUCKET": "b", "BACKUP_S3_SECRET_ACCESS_KEY": "s3cret"}
    with pytest.raises(OffsiteError) as exc:
        OffsiteConfig.from_env(env)
    assert "BACKUP_S3_ENDPOINT" in str(exc.value) and "s3cret" not in str(exc.value)


def test_cli_upload_backup(tmp_path, monkeypatch, capsys):
    path = tmp_path / _name(date(2026, 12, 16))
    path.write_bytes(b"x")
    client = FakeS3()
    monkeypatch.setattr("cinemate.offsite.make_client", lambda config: client)
    for name in OFFSITE_ENV:
        monkeypatch.setenv(name, "v")
    assert cli.main(["upload-backup", "--file", str(path)]) == 0
    assert _name(date(2026, 12, 16)) in client.keys
    monkeypatch.delenv("BACKUP_S3_BUCKET")
    assert cli.main(["upload-backup", "--file", str(path)]) == 1
    assert "BACKUP_S3_BUCKET" in capsys.readouterr().err
