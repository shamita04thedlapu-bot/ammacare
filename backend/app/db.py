import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from .config import DATABASE_PATH

DEMO_WOMEN = [
    ("w1", "లక్ష్మి", 24, 28, "ASHA-01", "ANM-01"),
    ("w2", "సీత", 29, 34, "ASHA-01", "ANM-01"),
    ("w3", "కవిత", 22, 21, "ASHA-02", "ANM-01"),
    ("w4", "పద్మ", 31, 32, "ASHA-02", "ANM-02"),
    ("w5", "రేణుక", 26, 18, "ASHA-03", "ANM-02"),
    ("w6", "సరోజ", 27, 36, "ASHA-03", "ANM-02"),
    ("w7", "మాధవి", 23, 25, "ASHA-04", "ANM-03"),
    ("w8", "అనిత", 30, 30, "ASHA-04", "ANM-03"),
]


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def connect():
    db_path = Path(DATABASE_PATH)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(str(db_path), timeout=10, check_same_thread=False)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def init_db():
    with connect() as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS women (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, age INTEGER NOT NULL,
                weeks_pregnant INTEGER NOT NULL, asha_id TEXT NOT NULL, anm_id TEXT NOT NULL,
                priority TEXT NOT NULL DEFAULT 'yellow', last_contact TEXT
            );
            CREATE TABLE IF NOT EXISTS calls (
                id TEXT PRIMARY KEY, woman_id TEXT NOT NULL REFERENCES women(id),
                status TEXT NOT NULL, current_index INTEGER NOT NULL DEFAULT 0,
                answers TEXT NOT NULL DEFAULT '{}', transcript TEXT NOT NULL DEFAULT '[]',
                retry_counts TEXT NOT NULL DEFAULT '{}',
                started_at TEXT NOT NULL, ended_at TEXT
            );
            CREATE TABLE IF NOT EXISTS alerts (
                id TEXT PRIMARY KEY, woman_id TEXT NOT NULL REFERENCES women(id),
                call_id TEXT NOT NULL REFERENCES calls(id), priority TEXT NOT NULL,
                fired_rule TEXT NOT NULL, recipients TEXT NOT NULL,
                created_at TEXT NOT NULL, acknowledged_at TEXT,
                escalated INTEGER NOT NULL DEFAULT 0, retry_count INTEGER NOT NULL DEFAULT 0
            );
        """)
        alert_columns = {row[1] for row in db.execute("PRAGMA table_info(alerts)")}
        if "retry_count" not in alert_columns:
            db.execute("ALTER TABLE alerts ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0")
        call_columns = {row[1] for row in db.execute("PRAGMA table_info(calls)")}
        if "retry_counts" not in call_columns:
            db.execute("ALTER TABLE calls ADD COLUMN retry_counts TEXT NOT NULL DEFAULT '{}'")
        db.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_alerts_call_id ON alerts(call_id)")
        # Uncontacted fictional profiles are due for a check-in, not assumed healthy.
        db.execute("UPDATE women SET priority='yellow' WHERE last_contact IS NULL AND priority='green'")
        db.executemany(
            "INSERT OR IGNORE INTO women(id,name,age,weeks_pregnant,asha_id,anm_id) VALUES(?,?,?,?,?,?)",
            DEMO_WOMEN,
        )


def reset_demo_db():
    with connect() as db:
        db.execute("DELETE FROM alerts")
        db.execute("DELETE FROM calls")
        db.execute("UPDATE women SET priority='yellow',last_contact=NULL")


def json_field(row, key):
    value = dict(row)
    value[key] = json.loads(value[key])
    return value
