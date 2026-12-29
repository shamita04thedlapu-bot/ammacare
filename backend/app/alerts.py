import json
from uuid import uuid4

from fastapi import WebSocket

from .db import connect, now_iso


class AlertHub:
    def __init__(self):
        self.connections: set[WebSocket] = set()

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.connections.add(websocket)

    def disconnect(self, websocket: WebSocket):
        self.connections.discard(websocket)

    async def publish(self, event: dict):
        stale = []
        for socket in list(self.connections):
            try:
                await socket.send_json(event)
            except Exception:
                stale.append(socket)
        for socket in stale:
            self.disconnect(socket)


hub = AlertHub()


def create_alert(woman_id: str, call_id: str, decision):
    with connect() as db:
        existing = db.execute("""
            SELECT a.*, w.name AS woman_name, w.weeks_pregnant, w.asha_id, w.anm_id
            FROM alerts a JOIN women w ON w.id=a.woman_id
            WHERE a.call_id=?
        """, (call_id,)).fetchone()
        if existing:
            item = dict(existing)
            item["recipients"] = json.loads(item["recipients"])
            item["escalated"] = bool(item["escalated"])
            return item

        alert_id = str(uuid4())
        created_at = now_iso()
        recipients = list(decision.alert_recipients)
        db.execute(
            "INSERT INTO alerts(id,woman_id,call_id,priority,fired_rule,recipients,created_at) VALUES(?,?,?,?,?,?,?)",
            (alert_id, woman_id, call_id, decision.priority, decision.fired_rule,
             json.dumps(recipients), created_at),
        )
        db.execute("UPDATE women SET priority=? WHERE id=?", (decision.priority, woman_id))
        woman = db.execute(
            "SELECT name AS woman_name, weeks_pregnant, asha_id, anm_id FROM women WHERE id=?",
            (woman_id,),
        ).fetchone()
    alert = {
        "id": alert_id, "woman_id": woman_id, "call_id": call_id,
        "priority": decision.priority, "fired_rule": decision.fired_rule,
        "recipients": recipients, "created_at": created_at,
        "acknowledged_at": None, "escalated": False, "retry_count": 0,
    }
    if woman:
        alert.update(dict(woman))
    return alert


async def publish_alert(alert):
    await hub.publish({"type": "alert", "alert": alert})
