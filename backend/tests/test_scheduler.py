import asyncio

from fastapi.testclient import TestClient

from app import db
from app.main import app
from app.scheduler import escalate_unacknowledged


def test_unacknowledged_alert_records_retry_and_escalates_to_anm(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DATABASE_PATH", str(tmp_path / "escalate.db"))
    db.init_db()
    client = TestClient(app)
    call = client.post("/api/calls", json={"woman_id": "w5"}).json()
    alert = client.post(f"/api/calls/{call['call_id']}/end").json()["alert"]

    escalated = asyncio.run(escalate_unacknowledged(alert["id"]))

    assert escalated["retry_count"] == 1
    assert escalated["escalated"] == 1
    assert escalated["recipients"] == ["ASHA", "ANM"]
    assert client.get("/api/alerts").json()[0]["escalated"] == 1


def test_acknowledged_alert_is_not_retried_or_escalated(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DATABASE_PATH", str(tmp_path / "ack.db"))
    db.init_db()
    client = TestClient(app)
    call = client.post("/api/calls", json={"woman_id": "w6"}).json()
    alert = client.post(f"/api/calls/{call['call_id']}/end").json()["alert"]
    client.patch(f"/api/alerts/{alert['id']}/acknowledge")

    result = asyncio.run(escalate_unacknowledged(alert["id"]))

    assert result is None
    assert client.get("/api/alerts").json() == []
