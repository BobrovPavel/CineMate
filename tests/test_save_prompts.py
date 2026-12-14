from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from cinemate.api.app import create_app
from cinemate.cli import main
from cinemate.db.models import Event, User
from cinemate.db.session import create_all, make_engine
from cinemate.services.metrics import save_prompt_stats
from cinemate.services.save_prompts import log_save_prompt

NOW = datetime(2026, 12, 14, tzinfo=UTC)


@pytest.fixture
def db():
    engine = make_engine("sqlite:///:memory:")
    create_all(engine)
    with Session(engine) as s:
        s.add_all([User(id=1), User(id=2), User(id=3)])
        s.commit()
        yield s


def _event(s, user_id, type_, reason=None, at=NOW):
    payload = {"reason": reason} if reason else None
    s.add(Event(user_id=user_id, session_id="x", type=type_, payload=payload, created_at=at))


def test_log_save_prompt_stores_the_reason(db):
    user = db.get(User, 1)
    event = log_save_prompt(db, user, "shown", "first_like")
    assert (event.type, event.payload) == ("save_prompt_shown", {"reason": "first_like"})
    assert log_save_prompt(db, user, "clicked", "import").type == "save_prompt_clicked"


@pytest.mark.parametrize(("action", "reason"), [("seen", "import"), ("shown", "bored")])
def test_log_save_prompt_rejects_unknown_values(db, action, reason):
    with pytest.raises(ValueError):
        log_save_prompt(db, db.get(User, 1), action, reason)


def test_stats_count_shown_clicked_and_saved_per_reason(db):
    _event(db, 1, "save_prompt_shown", "first_like")
    _event(db, 1, "save_prompt_clicked", "first_like", NOW + timedelta(minutes=1))
    _event(db, 1, "profile_saved", None, NOW + timedelta(minutes=2))
    _event(db, 2, "save_prompt_shown", "first_like")
    _event(db, 2, "save_prompt_shown", "ratings_15")
    # saved before the prompt was first shown: not counted
    _event(db, 3, "profile_saved", None, NOW - timedelta(days=1))
    _event(db, 3, "save_prompt_shown", "ratings_15")
    db.commit()
    stats = save_prompt_stats(db)
    assert list(stats) == ["first_like", "ratings_15"]
    first = stats["first_like"]
    assert (first.shown, first.clicked, first.users, first.saved) == (2, 1, 2, 1)
    assert first.saved_share == 0.5
    assert (stats["ratings_15"].users, stats["ratings_15"].saved) == (2, 0)


def test_stats_since_and_empty(db):
    assert save_prompt_stats(db) == {}
    _event(db, 1, "save_prompt_shown", "import", NOW - timedelta(days=10))
    db.commit()
    assert save_prompt_stats(db, NOW - timedelta(days=1)) == {}
    assert save_prompt_stats(db)["import"].saved_share == 0.0


def test_metrics_command_prints_prompts(tmp_path, capsys):
    url = f"sqlite:///{tmp_path / 'p.db'}"
    engine = make_engine(url)
    create_all(engine)
    with Session(engine) as s:
        s.add(User(id=1))
        s.flush()
        _event(s, 1, "save_prompt_shown", "second_visit")
        _event(s, 1, "profile_saved", None, NOW + timedelta(minutes=1))
        s.commit()
    assert main(["metrics", "--database-url", url]) == 0
    out = capsys.readouterr().out
    assert "second_visit: shown 1 (1 people), clicked 0, saved 1 (1.0000)" in out


def test_api_logs_prompt_events_and_reports_saved():
    app = create_app("sqlite:///:memory:")
    with TestClient(app) as client:
        assert (
            client.post("/api/save-prompt", json={"action": "shown", "reason": "x"}).status_code
            == 401
        )
        client.post("/api/session")
        assert client.get("/api/me").json()["saved"] is False
        body = {"action": "shown", "reason": "ratings_15"}
        assert client.post("/api/save-prompt", json=body).json() == {"ok": True}
        bad = client.post("/api/save-prompt", json={"action": "shown", "reason": "bored"})
        assert bad.status_code == 422
        client.post("/api/profile/link")
        assert client.get("/api/me").json()["saved"] is True
    with app.state.session_factory() as s:
        types = list(s.scalars(select(Event.type).order_by(Event.id)))
    assert types == ["save_prompt_shown", "profile_saved"]
