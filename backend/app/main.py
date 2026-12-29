import asyncio
import json
from contextlib import asynccontextmanager
from typing import Literal
from uuid import uuid4

import httpx
from fastapi import FastAPI, File, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from .alerts import create_alert, hub, publish_alert
from .config import MOCK, SARVAM_API_KEY, SARVAM_STT_MODEL, SARVAM_TTS_MODEL, SARVAM_TTS_SPEAKER
from .db import connect, init_db, json_field, now_iso, reset_demo_db
from .questions import QUESTIONS
from .rules import DANGER_SIGNS, classify_risk
from .scheduler import cancel_escalation, clear_escalations, schedule_escalation, start_scheduler, stop_scheduler
from .services.interpret import InterpretationError, _mock_answer, interpret_reply

_call_locks: dict[str, asyncio.Lock] = {}


def _get_call_lock(call_id: str) -> asyncio.Lock:
    lock = _call_locks.get(call_id)
    if lock is None:
        lock = asyncio.Lock()
        _call_locks[call_id] = lock
    return lock


@asynccontextmanager
async def lifespan(_app):
    init_db()
    start_scheduler()
    yield
    stop_scheduler()


app = FastAPI(title="AmmaCare", description="Demo follow-up workflow; not a diagnostic tool.", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1):517\d+",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class StartCall(BaseModel):
    woman_id: str


class Reply(BaseModel):
    text: str = Field(max_length=2000)
    answer: Literal["yes", "no"] | None = None


class SpeechText(BaseModel):
    text: str = Field(min_length=1, max_length=2500)


def _get_call(call_id):
    with connect() as db:
        row = db.execute("SELECT * FROM calls WHERE id=?", (call_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Call not found")
    return row


def _record_alert(woman_id, call_id, decision):
    alert = create_alert(woman_id, call_id, decision)
    if not alert.get("acknowledged_at") and not alert.get("escalated"):
        schedule_escalation(alert["id"])
    return alert


async def _notify(alert):
    if alert:
        await publish_alert(alert)


def _call_response(row, alert=None, patient_message=None):
    transcript = json.loads(row["transcript"])
    index = row["current_index"]
    retries = json.loads(row["retry_counts"] or "{}")
    question = dict(QUESTIONS[index]) if row["status"] == "active" and index < len(QUESTIONS) else None
    if question and int(retries.get(question["id"], 0)) > 0:
        question["text"] = question["repeat_text"]
    return {
        "call_id": row["id"], "status": row["status"], "question_index": index,
        "total_questions": len(QUESTIONS),
        "question": question,
        "retry_attempt": int(retries.get(question["id"], 0)) if question else 0,
        "max_retries": 2,
        "transcript": transcript, "alert": alert, "patient_message": patient_message,
    }


@app.get("/api/health")
def health():
    return {"ok": True, "mock": MOCK}


@app.post("/api/speech")
async def speech(payload: SpeechText):
    if MOCK:
        return {"mock": True, "audio": None}
    if not SARVAM_API_KEY:
        raise HTTPException(503, "SARVAM_API_KEY is missing")
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.post(
                "https://api.sarvam.ai/text-to-speech",
                headers={"api-subscription-key": SARVAM_API_KEY},
                json={"text": payload.text, "language_code": "te-IN", "model": SARVAM_TTS_MODEL, "speaker": SARVAM_TTS_SPEAKER},
            )
            response.raise_for_status()
            audio = response.json()["audios"][0]
            return {"mock": False, "audio": audio, "mime_type": "audio/wav"}
    except Exception as exc:
        raise HTTPException(502, "Telugu speech generation failed") from exc


@app.get("/api/questions")
def questions():
    return QUESTIONS


@app.get("/api/women")
def list_women():
    with connect() as db:
        rows = db.execute("""
              SELECT w.*, c.id AS call_id, c.status AS call_status, c.transcript, c.answers,
                     (SELECT COUNT(*) FROM alerts WHERE woman_id=w.id AND acknowledged_at IS NULL) AS open_alert_count,
                     (SELECT acknowledged_at FROM alerts WHERE woman_id=w.id ORDER BY created_at DESC, rowid DESC LIMIT 1) AS latest_alert_acknowledged_at
            FROM women w
            LEFT JOIN calls c ON c.id=(SELECT id FROM calls WHERE woman_id=w.id ORDER BY started_at DESC, rowid DESC LIMIT 1)
            ORDER BY CASE w.priority WHEN 'red' THEN 0 WHEN 'yellow' THEN 1 ELSE 2 END,
                     w.weeks_pregnant DESC
        """).fetchall()
    result = []
    for row in rows:
        person = dict(row)
        person["transcript"] = json.loads(person["transcript"]) if person["transcript"] else []
        answers = json.loads(person["answers"]) if person["answers"] else {}
        if person["call_status"] and person["call_status"] != "active":
            person["last_rule"] = classify_risk(answers, call_status=person["call_status"]).fired_rule
        else:
            person["last_rule"] = None
        result.append(person)
    return result


@app.get("/api/alerts")
def list_alerts():
    with connect() as db:
        rows = db.execute("""
            SELECT a.*, w.name AS woman_name, w.weeks_pregnant, w.asha_id, w.anm_id
            FROM alerts a JOIN women w ON w.id=a.woman_id
            WHERE a.acknowledged_at IS NULL
            ORDER BY CASE a.priority WHEN 'red' THEN 0 ELSE 1 END, a.created_at DESC
        """).fetchall()
    return [json_field(row, "recipients") for row in rows]


@app.post("/api/calls")
def start_call(payload: StartCall):
    with connect() as db:
        woman = db.execute("SELECT id FROM women WHERE id=?", (payload.woman_id,)).fetchone()
        if not woman:
            raise HTTPException(404, "Demo woman not found")
        existing = db.execute(
            "SELECT * FROM calls WHERE woman_id=? AND status='active' ORDER BY started_at DESC, rowid DESC LIMIT 1",
            (payload.woman_id,),
        ).fetchone()
        if existing:
            return {**_call_response(existing), "resumed": True}
        call_id = str(uuid4())
        db.execute(
            "INSERT INTO calls(id,woman_id,status,current_index,answers,transcript,started_at) VALUES(?,?,'active',0,'{}','[]',?)",
            (call_id, payload.woman_id, now_iso()),
        )
        row = db.execute("SELECT * FROM calls WHERE id=?", (call_id,)).fetchone()
    return {**_call_response(row), "resumed": False}


async def _submit_answer(call_id: str, payload: Reply):
    async with _get_call_lock(call_id):
        row = _get_call(call_id)
        if row["status"] != "active" or row["current_index"] >= len(QUESTIONS):
            raise HTTPException(409, "This call is not accepting replies")
        question = QUESTIONS[row["current_index"]]
        answers = json.loads(row["answers"])
        transcript = json.loads(row["transcript"])
        retry_counts = json.loads(row["retry_counts"] or "{}")
        retry_count = int(retry_counts.get(question["id"], 0))
        if payload.answer:
            answer = payload.answer
        else:
            try:
                result = await interpret_reply(question["id"], payload.text)
                answer = result["answer"]
            except InterpretationError as exc:
                # An outage must not delay an exact "yes". It can never turn into a "no".
                if _mock_answer(payload.text) != "yes":
                    raise HTTPException(503, f"Groq reply classification failed (heard: {payload.text}). Use the Yes/No buttons or retry.") from exc
                answer = "yes"

        if retry_count == 0:
            transcript.append({"speaker": "agent", "text": question["text"], "symptom": question["id"]})
        transcript.append({"speaker": "patient", "text": payload.text, "symptom": question["id"], "answer": answer})

        if answer == "unclear" and retry_count < 2:
            retry_count += 1
            retry_counts[question["id"]] = retry_count
            transcript.append({"speaker": "agent", "text": question["repeat_text"], "symptom": question["id"], "clarification": True})
            with connect() as db:
                db.execute(
                    "UPDATE calls SET retry_counts=?,transcript=? WHERE id=? AND status='active' AND current_index=?",
                    (json.dumps(retry_counts), json.dumps(transcript, ensure_ascii=False), call_id, row["current_index"]),
                )
            response = _call_response(_get_call(call_id))
            response.update({"retry": True, "heard": payload.text, "answer": "unclear"})
            return response

        answers[question["id"]] = answer
        index = row["current_index"] + 1
        detected_red = question["id"] in DANGER_SIGNS and answer == "yes"
        with connect() as db:
            updated = db.execute(
                "UPDATE calls SET current_index=?,answers=?,transcript=? WHERE id=? AND status='active' AND current_index=?",
                (index, json.dumps(answers), json.dumps(transcript, ensure_ascii=False), call_id, row["current_index"]),
            )
            if updated.rowcount == 0:
                raise HTTPException(409, "This call state changed; please refresh")

        alert = None
        patient_message = None
        if detected_red:
            decision = classify_risk(answers)
            alert = _record_alert(row["woman_id"], call_id, decision)
            patient_message = decision.patient_message
            with connect() as db:
                db.execute("UPDATE calls SET status='urgent',ended_at=? WHERE id=?", (now_iso(), call_id))
                db.execute("UPDATE women SET last_contact=? WHERE id=?", (now_iso(), row["woman_id"]))
            await _notify(alert)
        elif index == len(QUESTIONS):
            decision = classify_risk(answers)
            now = now_iso()
            with connect() as db:
                db.execute("UPDATE calls SET status='completed',ended_at=? WHERE id=?", (now, call_id))
                if decision.priority == "yellow":
                    db.execute("UPDATE women SET last_contact=? WHERE id=?", (now, row["woman_id"]))
                else:
                    db.execute("UPDATE women SET priority='green',last_contact=? WHERE id=?", (now, row["woman_id"]))
            if decision.priority == "yellow":
                alert = _record_alert(row["woman_id"], call_id, decision)
                await _notify(alert)
        response = _call_response(_get_call(call_id), alert, patient_message)
        response.update({"retry": False, "heard": payload.text, "answer": answer})
        return response


@app.post("/api/calls/{call_id}/reply")
async def submit_reply(call_id: str, payload: Reply):
    return await _submit_answer(call_id, payload)


@app.post("/api/calls/{call_id}/voice-reply")
async def submit_voice_reply(call_id: str, file: UploadFile = File(...)):
    _get_call(call_id)
    if MOCK:
        return await _submit_answer(call_id, Reply(text=""))
    if not SARVAM_API_KEY:
        raise HTTPException(503, "SARVAM_API_KEY is missing. Type a reply or use Yes/No.")
    try:
        audio_bytes = await file.read()
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.post(
                "https://api.sarvam.ai/speech-to-text",
                headers={"api-subscription-key": SARVAM_API_KEY},
                data={"model": SARVAM_STT_MODEL, "mode": "transcribe", "language_code": "te-IN"},
                files={"file": (file.filename or "reply.webm", audio_bytes, (file.content_type or "audio/webm").split(";")[0])},
            )
            response.raise_for_status()
            text = response.json().get("transcript", "").strip()
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(502, "Sarvam speech recognition failed. Type a reply or use Yes/No.") from exc
    return await _submit_answer(call_id, Reply(text=text))


@app.post("/api/demo/scenario/{scenario}")
async def run_demo_scenario(scenario: str):
    if scenario not in {"all-clear", "urgent", "missed-tablets", "no-acknowledgement"}:
        raise HTTPException(404, "Unknown demo simulation")
    woman_id = {"all-clear": "w1", "urgent": "w2", "missed-tablets": "w3", "no-acknowledgement": "w4"}[scenario]
    status = "completed"
    answers = {item["id"]: "no" for item in QUESTIONS}
    if scenario == "urgent":
        answers = {"bleeding": "yes"}
        status = "urgent"
    elif scenario == "missed-tablets":
        answers["missed_tablets"] = "yes"
    elif scenario == "no-acknowledgement":
        status = "cut_off"

    call_id = str(uuid4())
    now = now_iso()
    transcript = []
    for item in QUESTIONS:
        transcript.extend([
            {"speaker": "agent", "text": item["text"], "symptom": item["id"]},
            {"speaker": "patient", "text": "అవును" if answers[item["id"]] == "yes" else "లేదు", "symptom": item["id"], "answer": answers[item["id"]]},
        ])
        if scenario == "urgent" and item["id"] == "bleeding":
            break
    current_index = 1 if scenario == "urgent" else len(QUESTIONS)
    with connect() as db:
        db.execute(
            "INSERT INTO calls(id,woman_id,status,current_index,answers,transcript,started_at,ended_at) VALUES(?,?,?,?,?,?,?,?)",
            (call_id, woman_id, status, current_index, json.dumps(answers), json.dumps(transcript, ensure_ascii=False), now, now),
        )
        db.execute("UPDATE women SET last_contact=? WHERE id=?", (now, woman_id))
    decision = classify_risk(answers, call_status="cut_off" if scenario == "no-acknowledgement" else "completed")
    alert = None
    if decision.priority == "green":
        with connect() as db:
            db.execute("UPDATE women SET priority='green' WHERE id=?", (woman_id,))
    else:
        alert = _record_alert(woman_id, call_id, decision)
        await _notify(alert)
    if scenario == "no-acknowledgement":
        return {"simulation": scenario, "priority": decision.priority, "alert": alert, "call_id": call_id}
    return {"simulation": scenario, "priority": decision.priority, "alert": alert, "patient_message": decision.patient_message, "call_id": call_id}


@app.post("/api/demo/reset")
async def reset_demo():
    clear_escalations()
    _call_locks.clear()
    reset_demo_db()
    await hub.publish({"type": "reset"})
    return {"ok": True, "women": 8, "alerts": 0}


@app.post("/api/calls/{call_id}/end")
async def end_call(call_id: str):
    async with _get_call_lock(call_id):
        row = _get_call(call_id)
        if row["status"] != "active":
            return _call_response(row)
        now = now_iso()
        with connect() as db:
            db.execute("UPDATE calls SET status='cut_off',ended_at=? WHERE id=?", (now, call_id))
            db.execute("UPDATE women SET last_contact=? WHERE id=?", (now, row["woman_id"]))
        decision = classify_risk(json.loads(row["answers"]), call_status="cut_off")
        alert = _record_alert(row["woman_id"], call_id, decision)
        await _notify(alert)
        return _call_response(_get_call(call_id), alert)


@app.get("/api/calls/{call_id}")
def get_call(call_id: str):
    row = _get_call(call_id)
    return {**_call_response(row), "answers": json.loads(row["answers"])}


@app.patch("/api/alerts/{alert_id}/acknowledge")
async def acknowledge_alert(alert_id: str):
    with connect() as db:
        db.execute(
            "UPDATE alerts SET acknowledged_at=? WHERE id=? AND acknowledged_at IS NULL",
            (now_iso(), alert_id),
        )
        row = db.execute("""
            SELECT a.*, w.name AS woman_name, w.weeks_pregnant, w.asha_id, w.anm_id
            FROM alerts a JOIN women w ON w.id=a.woman_id
            WHERE a.id=?
        """, (alert_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Alert not found")
    cancel_escalation(alert_id)
    alert = json_field(row, "recipients")
    await hub.publish({"type": "acknowledge", "alert": alert})
    return alert


@app.websocket("/ws/alerts")
async def alert_socket(websocket: WebSocket):
    await hub.connect(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        hub.disconnect(websocket)
