import json
from datetime import datetime, timedelta, timezone

from apscheduler.schedulers.asyncio import AsyncIOScheduler

from .alerts import hub
from .config import DEMO_MINUTES
from .db import connect, json_field

scheduler = AsyncIOScheduler(timezone="UTC")


def start_scheduler():
    if not scheduler.running:
        scheduler.start()


def stop_scheduler():
    if scheduler.running:
        scheduler.shutdown(wait=False)


def schedule_escalation(alert_id: str):
    if scheduler.running:
        scheduler.add_job(
            escalate_unacknowledged,
            trigger="date",
            run_date=datetime.now(timezone.utc) + timedelta(minutes=DEMO_MINUTES),
            args=[alert_id],
            id=f"escalate-{alert_id}",
            replace_existing=True,
        )


def cancel_escalation(alert_id: str):
    if scheduler.running:
        job_id = f"escalate-{alert_id}"
        if scheduler.get_job(job_id):
            scheduler.remove_job(job_id)


def clear_escalations():
    if scheduler.running:
        scheduler.remove_all_jobs()


async def escalate_unacknowledged(alert_id: str):
    """Record one simulated retry and add ANM if the alert is still open."""
    with connect() as db:
        row = db.execute("""
            SELECT a.*, w.name AS woman_name, w.weeks_pregnant, w.asha_id, w.anm_id
            FROM alerts a JOIN women w ON w.id=a.woman_id
            WHERE a.id=? AND a.acknowledged_at IS NULL AND a.escalated=0
        """, (alert_id,)).fetchone()
        if not row:
            return None
        recipients = json.loads(row["recipients"])
        if "ANM" not in recipients:
            recipients.append("ANM")
        db.execute(
            "UPDATE alerts SET recipients=?,escalated=1,retry_count=retry_count+1 WHERE id=? AND acknowledged_at IS NULL",
            (json.dumps(recipients), alert_id),
        )
        updated = db.execute("SELECT * FROM alerts WHERE id=?", (alert_id,)).fetchone()
        alert = json_field(updated, "recipients")
        alert.update({
            "woman_name": row["woman_name"],
            "weeks_pregnant": row["weeks_pregnant"],
            "asha_id": row["asha_id"],
            "anm_id": row["anm_id"],
        })
    await hub.publish({"type": "escalation", "alert": alert, "event": "simulated_retry_call"})
    return alert