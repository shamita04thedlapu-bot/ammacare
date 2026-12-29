from fastapi.testclient import TestClient

from app import db
from app import main as main_module
from app.main import app
from app.services.interpret import InterpretationError


def test_demo_data_and_green_completed_call(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DATABASE_PATH", str(tmp_path / "test.db"))
    db.init_db()
    client = TestClient(app)
    assert len(client.get("/api/women").json()) == 8
    call = client.post("/api/calls", json={"woman_id": "w1"}).json()
    assert call["question"]["id"] == "bleeding"
    for _ in range(11):
        call = client.post(f"/api/calls/{call['call_id']}/reply", json={"text": "లేదు"}).json()
    assert call["status"] == "completed"
    women = {person["id"]: person for person in client.get("/api/women").json()}
    assert women["w1"]["priority"] == "green"
    assert women["w1"]["last_rule"] == "all_questions_clearly_no"


def test_red_alert_is_created_before_call_ends(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DATABASE_PATH", str(tmp_path / "red.db"))
    db.init_db()
    client = TestClient(app)
    call = client.post("/api/calls", json={"woman_id": "w2"}).json()
    result = client.post(f"/api/calls/{call['call_id']}/reply", json={"text": "అవును"}).json()
    assert result["status"] == "urgent"
    assert result["alert"]["priority"] == "red"
    assert result["alert"]["recipients"] == ["ASHA", "ANM"]
    assert "108" in result["patient_message"]
    assert len(client.get("/api/alerts").json()) == 1


def test_cut_off_call_creates_yellow_alert(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DATABASE_PATH", str(tmp_path / "cutoff.db"))
    db.init_db()
    client = TestClient(app)
    call = client.post("/api/calls", json={"woman_id": "w3"}).json()
    result = client.post(f"/api/calls/{call['call_id']}/end").json()
    assert result["status"] == "cut_off"
    assert result["alert"]["priority"] == "yellow"
    assert result["alert"]["recipients"] == ["ASHA"]


def test_mock_voice_upload_is_unclear_not_green(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DATABASE_PATH", str(tmp_path / "voice.db"))
    db.init_db()
    client = TestClient(app)
    call = client.post("/api/calls", json={"woman_id": "w4"}).json()
    result = client.post(
        f"/api/calls/{call['call_id']}/voice-reply",
        files={"file": ("reply.webm", b"demo audio", "audio/webm")},
    ).json()
    assert result["answer"] == "unclear"
    assert result["status"] == "active"


def test_llm_failure_on_final_question_creates_yellow_not_green(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DATABASE_PATH", str(tmp_path / "llm-error.db"))
    db.init_db()
    client = TestClient(app)
    call = client.post("/api/calls", json={"woman_id": "w7"}).json()
    for _ in range(10):
        call = client.post(f"/api/calls/{call['call_id']}/reply", json={"text": "లేదు"}).json()

    async def fail_classification(_symptom, _text):
        raise InterpretationError("demo model error")

    monkeypatch.setattr(main_module, "interpret_reply", fail_classification)
    result = client.post(f"/api/calls/{call['call_id']}/reply", json={"text": "లేదు"}).json()

    assert "Groq" in result["detail"]
    assert client.get("/api/alerts").json() == []
    result = client.post(f"/api/calls/{call['call_id']}/end").json()
    assert result["alert"]["priority"] == "yellow"


def test_exact_yes_still_alerts_when_llm_is_down(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DATABASE_PATH", str(tmp_path / "outage.db"))
    db.init_db()
    client = TestClient(app)

    async def fail(_symptom, _text):
        raise InterpretationError("down")

    monkeypatch.setattr(main_module, "interpret_reply", fail)
    call = client.post("/api/calls", json={"woman_id": "w5"}).json()
    result = client.post(f"/api/calls/{call['call_id']}/reply", json={"text": "అవును."}).json()
    assert result["alert"]["priority"] == "red"


def test_unclear_reply_retries_twice_then_advances_as_yellow(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DATABASE_PATH", str(tmp_path / "retry.db"))
    db.init_db()
    client = TestClient(app)
    call = client.post("/api/calls", json={"woman_id": "w8"}).json()
    first_prompt = call["question"]["text"]

    # First two unclear replies stay on question 0 with repeat_text.
    r1 = client.post(f"/api/calls/{call['call_id']}/reply", json={"text": "తెలియదు"}).json()
    assert r1["retry"] is True
    assert r1["retry_attempt"] == 1
    assert r1["question_index"] == 0
    assert r1["question"]["id"] == "bleeding"
    assert r1["question"]["text"] != first_prompt

    r2 = client.post(f"/api/calls/{call['call_id']}/reply", json={"text": "ఏమో"}).json()
    assert r2["retry"] is True
    assert r2["retry_attempt"] == 2
    assert r2["question_index"] == 0
    assert r2["question"]["id"] == "bleeding"

    # Third unclear reply records unclear and moves to question 1.
    r3 = client.post(f"/api/calls/{call['call_id']}/reply", json={"text": "అర్థం కాలేదు"}).json()
    assert r3["retry"] is False
    assert r3["answer"] == "unclear"
    assert r3["question_index"] == 1
    assert r3["retry_attempt"] == 0

    for _ in range(10):
        r3 = client.post(f"/api/calls/{call['call_id']}/reply", json={"text": "లేదు"}).json()
    assert r3["status"] == "completed"
    assert r3["alert"]["priority"] == "yellow"
    assert r3["alert"]["fired_rule"] == "unclear_or_missing_answer"


def test_demo_scenarios_and_reset(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DATABASE_PATH", str(tmp_path / "demo.db"))
    db.init_db()
    client = TestClient(app)

    assert client.post("/api/demo/scenario/unknown").status_code == 404

    clear = client.post("/api/demo/scenario/all-clear").json()
    assert clear["priority"] == "green"
    assert clear["alert"] is None

    urgent = client.post("/api/demo/scenario/urgent").json()
    assert urgent["priority"] == "red"
    assert urgent["alert"]["recipients"] == ["ASHA", "ANM"]
    assert "108" in urgent["patient_message"]
    urgent_call = client.get(f"/api/calls/{urgent['call_id']}").json()
    assert urgent_call["question_index"] == 1
    assert urgent_call["answers"] == {"bleeding": "yes"}

    missed = client.post("/api/demo/scenario/missed-tablets").json()
    assert missed["priority"] == "yellow"
    assert missed["alert"]["fired_rule"] == "missed_tablets_or_checkup"

    no_ack = client.post("/api/demo/scenario/no-acknowledgement").json()
    assert no_ack["priority"] == "yellow"
    assert no_ack["alert"]["fired_rule"] == "call_unanswered_or_cut_off"

    reset = client.post("/api/demo/reset").json()
    assert reset == {"ok": True, "women": 8, "alerts": 0}
    assert client.get("/api/alerts").json() == []
    assert all(w["priority"] == "yellow" and w["last_contact"] is None for w in client.get("/api/women").json())


def test_mock_speech_endpoint(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DATABASE_PATH", str(tmp_path / "speech.db"))
    db.init_db()
    client = TestClient(app)
    res = client.post("/api/speech", json={"text": "మీకు జ్వరం ఉందా?"})
    assert res.status_code == 200
    assert res.json() == {"mock": True, "audio": None}


def test_duplicate_active_call_resumes_and_completed_call_rejects_replies(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DATABASE_PATH", str(tmp_path / "dedupe.db"))
    db.init_db()
    client = TestClient(app)

    first = client.post("/api/calls", json={"woman_id": "w1"}).json()
    assert first["resumed"] is False
    second = client.post("/api/calls", json={"woman_id": "w1"}).json()
    assert second["resumed"] is True
    assert second["call_id"] == first["call_id"]

    # Complete the call cleanly with 11 "no" replies, then verify further replies get 409.
    for _ in range(11):
        res = client.post(f"/api/calls/{first['call_id']}/reply", json={"text": "లేదు"})
        assert res.status_code == 200
    assert res.json()["status"] == "completed"

    extra = client.post(f"/api/calls/{first['call_id']}/reply", json={"text": "లేదు"})
    assert extra.status_code == 409

    # Ending an already-completed call does not create an alert.
    end_res = client.post(f"/api/calls/{first['call_id']}/end").json()
    assert end_res["status"] == "completed"
    assert client.get("/api/alerts").json() == []


def test_duplicate_alert_per_call_is_prevented_and_ack_broadcasts(tmp_path, monkeypatch):
    from app.alerts import create_alert
    from app.rules import classify_risk

    monkeypatch.setattr(db, "DATABASE_PATH", str(tmp_path / "alert-dedupe.db"))
    db.init_db()
    client = TestClient(app)

    call = client.post("/api/calls", json={"woman_id": "w2"}).json()
    decision = classify_risk({"bleeding": "yes"})
    a1 = create_alert("w2", call["call_id"], decision)
    a2 = create_alert("w2", call["call_id"], decision)
    assert a1["id"] == a2["id"]
    assert a1["woman_name"] == "సీత"
    assert len(client.get("/api/alerts").json()) == 1

    ack = client.patch(f"/api/alerts/{a1['id']}/acknowledge").json()
    assert ack["acknowledged_at"] is not None
    assert client.get("/api/alerts").json() == []
