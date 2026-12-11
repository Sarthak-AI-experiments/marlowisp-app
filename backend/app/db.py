"""SQLite persistence — availabilities, patients, appointments, call log.

This is the real scheduling database the local provider runs on. Survives
restarts; swapping SCHEDULING_PROVIDER to "nexhealth" later keeps this as the
dashboard's source of truth while writes also flow to the PMS.
"""
import json
import sqlite3
import threading
from datetime import datetime, timedelta
from pathlib import Path

DB_PATH = Path(__file__).resolve().parents[1] / "data.db"

_lock = threading.Lock()
_conn = sqlite3.connect(DB_PATH, check_same_thread=False)
_conn.row_factory = sqlite3.Row

SCHEMA = """
CREATE TABLE IF NOT EXISTS availabilities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    begin_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    days TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS patients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id INTEGER,
    patient_name TEXT NOT NULL,
    slot_label TEXT NOT NULL,
    start_time TEXT,
    status TEXT NOT NULL DEFAULT 'booked',
    source TEXT NOT NULL DEFAULT 'local',
    external_id TEXT,
    booked_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS blocked_slots (
    start_time TEXT PRIMARY KEY,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS email_verifications (
    email TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    verified INTEGER NOT NULL DEFAULT 0,
    last_sent_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    company TEXT,
    message TEXT,
    ip TEXT,
    created_at TEXT NOT NULL
);
-- Every demo prospect who requests a verification code: practice name + email,
-- deduped by email. This is the lead list from the "Talk to Aria" flow.
CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    practice_name TEXT,
    ip TEXT,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    request_count INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS usage_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,        -- 'call' | 'session' | 'code_request'
    email TEXT,
    ip TEXT,
    device TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usage_created ON usage_events(created_at);
CREATE TABLE IF NOT EXISTS calls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    call_id TEXT,
    timestamp TEXT NOT NULL,
    patient_name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    scenario TEXT NOT NULL DEFAULT 'recall',
    outcome TEXT NOT NULL,
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    summary TEXT NOT NULL DEFAULT '',
    transcript TEXT NOT NULL DEFAULT '',
    recording_url TEXT
);
"""


def _execute(query: str, params: tuple = ()) -> sqlite3.Cursor:
    with _lock:
        cur = _conn.execute(query, params)
        _conn.commit()
        return cur


def _rows(query: str, params: tuple = ()) -> list[dict]:
    with _lock:
        return [dict(r) for r in _conn.execute(query, params).fetchall()]


def init():
    with _lock:
        _conn.executescript(SCHEMA)
        cols = [r[1] for r in _conn.execute("PRAGMA table_info(appointments)").fetchall()]
        if "call_id" not in cols:
            _conn.execute("ALTER TABLE appointments ADD COLUMN call_id TEXT")
        ucols = [r[1] for r in _conn.execute("PRAGMA table_info(usage_events)").fetchall()]
        if ucols and "device" not in ucols:
            _conn.execute("ALTER TABLE usage_events ADD COLUMN device TEXT")
        _conn.commit()


# ── Availabilities ────────────────────────────────────────────────────
# Model: ONE open-hours row per weekday. Re-setting a day replaces its hours
# (no stacking, no conflicting duplicates). A row stores a single day in `days`.

_WEEKDAY_ORDER = {d: i for i, d in enumerate(
    ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"])}


def set_availability(begin_time: str, end_time: str, days: list[str]) -> list[dict]:
    """Upsert open hours for each given weekday — replaces any existing hours for that day."""
    now = datetime.now().isoformat()
    with _lock:
        for day in days:
            _conn.execute("DELETE FROM availabilities WHERE days = ?", (day,))
            _conn.execute(
                "INSERT INTO availabilities (begin_time, end_time, days, created_at) VALUES (?, ?, ?, ?)",
                (begin_time, end_time, day, now),
            )
        _conn.commit()
    return list_availabilities()


def list_availabilities() -> list[dict]:
    rows = _rows("SELECT * FROM availabilities")
    out = []
    for r in rows:
        # tolerate legacy rows that stored a JSON list of days
        raw = r["days"]
        try:
            parsed = json.loads(raw)
            day_list = parsed if isinstance(parsed, list) else [str(parsed)]
        except (json.JSONDecodeError, TypeError):
            day_list = [raw]
        for d in day_list:
            out.append({"id": r["id"], "day": d, "beginTime": r["begin_time"], "endTime": r["end_time"]})
    out.sort(key=lambda a: _WEEKDAY_ORDER.get(a["day"], 9))
    return out


def remove_availability_day(day: str) -> bool:
    cur = _execute("DELETE FROM availabilities WHERE days = ?", (day,))
    return cur.rowcount > 0


def delete_availability(availability_id: int) -> bool:
    cur = _execute("DELETE FROM availabilities WHERE id = ?", (availability_id,))
    return cur.rowcount > 0


# ── Contact / lead submissions ────────────────────────────────────────

def create_contact(name: str, email: str, company: str, message: str, ip: str) -> dict:
    now = datetime.now().isoformat()
    cur = _execute(
        "INSERT INTO contacts (name, email, company, message, ip, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        (name, email, company, message, ip, now),
    )
    return {"id": cur.lastrowid, "name": name, "email": email, "company": company,
            "message": message, "createdAt": now}


def record_lead(email: str, practice_name: str, ip: str | None = None) -> tuple[dict, bool]:
    """Capture a prospect who entered their email to get a verification code.
    Deduped by email — a repeat request just refreshes last_seen_at, bumps the
    count, and updates the practice name if a non-empty one is supplied.
    Returns (lead, is_new) so the caller emails BD only on a first-time lead
    (not on every code resend)."""
    now = datetime.now().isoformat()
    name = (practice_name or "").strip()[:160]
    is_new = not _rows("SELECT 1 FROM leads WHERE email = ?", (email,))
    _execute(
        """INSERT INTO leads (email, practice_name, ip, created_at, last_seen_at, request_count)
           VALUES (?, ?, ?, ?, ?, 1)
           ON CONFLICT(email) DO UPDATE SET
             last_seen_at  = excluded.last_seen_at,
             request_count = request_count + 1,
             ip            = excluded.ip,
             practice_name = CASE WHEN excluded.practice_name != ''
                                  THEN excluded.practice_name ELSE leads.practice_name END""",
        (email, name, ip, now, now),
    )
    rows = _rows("SELECT * FROM leads WHERE email = ?", (email,))
    return (rows[0] if rows else {}), is_new


# ── App settings (key/value overrides, e.g. practice name from the intro) ──

def get_setting(key: str) -> str | None:
    rows = _rows("SELECT value FROM app_settings WHERE key = ?", (key,))
    return rows[0]["value"] if rows else None


def set_setting(key: str, value: str):
    _execute("INSERT INTO app_settings (key, value) VALUES (?, ?)"
             " ON CONFLICT(key) DO UPDATE SET value = excluded.value", (key, value))


# ── Email verification ────────────────────────────────────────────────

def upsert_verification(email: str, code: str, expires_at: str, sent_at: str):
    _execute(
        "INSERT INTO email_verifications (email, code, expires_at, attempts, verified, last_sent_at)"
        " VALUES (?, ?, ?, 0, 0, ?)"
        " ON CONFLICT(email) DO UPDATE SET code=excluded.code, expires_at=excluded.expires_at,"
        " attempts=0, verified=0, last_sent_at=excluded.last_sent_at",
        (email, code, expires_at, sent_at),
    )


def get_verification(email: str) -> dict | None:
    rows = _rows("SELECT * FROM email_verifications WHERE email = ?", (email,))
    return rows[0] if rows else None


def bump_verification_attempts(email: str):
    _execute("UPDATE email_verifications SET attempts = attempts + 1 WHERE email = ?", (email,))


def mark_verified(email: str):
    _execute("UPDATE email_verifications SET verified = 1 WHERE email = ?", (email,))


def is_email_verified(email: str) -> bool:
    r = get_verification(email)
    return bool(r and r["verified"])


# ── Usage / rate limiting ─────────────────────────────────────────────

def record_usage(kind: str, email: str | None, ip: str | None, device: str | None = None):
    _execute("INSERT INTO usage_events (kind, email, ip, device, created_at) VALUES (?, ?, ?, ?, ?)",
             (kind, email, ip, device or None, datetime.now().isoformat()))


def count_usage(kind: str, since_iso: str, *, email: str | None = None,
                ip: str | None = None, device: str | None = None) -> int:
    q = "SELECT COUNT(*) AS c FROM usage_events WHERE kind = ? AND created_at >= ?"
    params: list = [kind, since_iso]
    if email is not None:
        q += " AND email = ?"; params.append(email)
    if ip is not None:
        q += " AND ip = ?"; params.append(ip)
    if device is not None:
        q += " AND device = ?"; params.append(device)
    return _rows(q, tuple(params))[0]["c"]


def reserve_call_slot(email: str, ip: str, device: str, limits: list[tuple]) -> tuple[bool, str, dict]:
    """Atomically check every (since_iso, max, email?, ip?, device?, message, meta) limit
    and, if all pass, insert the call event — under one lock so concurrent requests can't
    each slip past the check before any write lands (closes the token-replay race)."""
    now = datetime.now().isoformat()
    with _lock:
        for since_iso, cap, by_email, by_ip, by_device, msg, meta in limits:
            q = "SELECT COUNT(*) AS c FROM usage_events WHERE kind='call' AND created_at >= ?"
            params: list = [since_iso]
            if by_email:
                q += " AND email = ?"; params.append(email)
            if by_ip:
                q += " AND ip = ?"; params.append(ip)
            if by_device:
                q += " AND device = ?"; params.append(device)
            if _conn.execute(q, tuple(params)).fetchone()[0] >= cap:
                return False, msg, meta
        _conn.execute("INSERT INTO usage_events (kind, email, ip, device, created_at) VALUES ('call', ?, ?, ?, ?)",
                      (email, ip, device or None, now))
        _conn.commit()
        return True, "", {}


# ── Blocked slots (practice removed a specific slot from offers) ─────

def block_slot(start_time: str):
    _execute("INSERT OR IGNORE INTO blocked_slots (start_time, created_at) VALUES (?, ?)",
             (start_time, datetime.now().isoformat()))


def unblock_all_slots() -> int:
    return _execute("DELETE FROM blocked_slots").rowcount


def blocked_start_times() -> set[str]:
    return {r["start_time"] for r in _rows("SELECT start_time FROM blocked_slots")}


# ── Patients ──────────────────────────────────────────────────────────

def find_patient(phone: str, name: str) -> dict | None:
    digits = "".join(ch for ch in (phone or "") if ch.isdigit())
    if digits:
        for r in _rows("SELECT * FROM patients"):
            if "".join(ch for ch in r["phone"] if ch.isdigit()) == digits:
                return r
    if name:
        rows = _rows(
            "SELECT * FROM patients WHERE lower(first_name || ' ' || last_name) = lower(?)", (name.strip(),)
        )
        if rows:
            return rows[0]
    return None


def create_patient(name: str, phone: str) -> dict:
    parts = name.split(maxsplit=1)
    first, last = parts[0], parts[1] if len(parts) > 1 else ""
    cur = _execute(
        "INSERT INTO patients (first_name, last_name, phone, created_at) VALUES (?, ?, ?, ?)",
        (first, last, phone or "", datetime.now().isoformat()),
    )
    return {"id": cur.lastrowid, "first_name": first, "last_name": last, "phone": phone}


# ── Appointments ──────────────────────────────────────────────────────

def create_appointment(patient_id: int | None, patient_name: str, slot_label: str,
                       start_time: str | None, source: str, external_id: str | None,
                       call_id: str | None = None) -> dict:
    now = datetime.now().isoformat()
    cur = _execute(
        "INSERT INTO appointments (patient_id, patient_name, slot_label, start_time, source, external_id, booked_at, call_id)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (patient_id, patient_name, slot_label, start_time, source, external_id, now, call_id),
    )
    return {"id": cur.lastrowid, "patientName": patient_name, "slot": slot_label,
            "startTime": start_time, "bookedAt": now, "status": "synced" if source == "nexhealth" else "booked"}


def list_appointments() -> list[dict]:
    return [
        {"id": r["id"], "patientName": r["patient_name"], "slot": r["slot_label"],
         "startTime": r["start_time"], "bookedAt": r["booked_at"],
         "status": "synced" if r["source"] == "nexhealth" else "booked"}
        for r in _rows("SELECT * FROM appointments ORDER BY booked_at DESC")
    ]


def booked_start_times() -> set[str]:
    return {r["start_time"] for r in _rows("SELECT start_time FROM appointments WHERE start_time IS NOT NULL")}


def appointment_for_call(call_id: str | None) -> dict | None:
    if not call_id:
        return None
    rows = _rows("SELECT * FROM appointments WHERE call_id = ? ORDER BY id DESC LIMIT 1", (call_id,))
    return rows[0] if rows else None


# ── Call log ──────────────────────────────────────────────────────────

def create_call_log(entry: dict) -> dict:
    cur = _execute(
        "INSERT INTO calls (call_id, timestamp, patient_name, phone, scenario, outcome,"
        " duration_seconds, summary, transcript, recording_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (entry.get("callId"), entry["timestamp"], entry["patientName"], entry.get("phone", ""),
         entry.get("scenario", "recall"), entry["outcome"], entry.get("durationSeconds", 0),
         entry.get("summary", ""), entry.get("transcript", ""), entry.get("recordingUrl")),
    )
    return {**entry, "id": cur.lastrowid}


def list_calls() -> list[dict]:
    return [
        {"id": r["id"], "callId": r["call_id"], "timestamp": r["timestamp"],
         "patientName": r["patient_name"], "phone": r["phone"], "scenario": r["scenario"],
         "outcome": r["outcome"], "durationSeconds": r["duration_seconds"],
         "summary": r["summary"], "recordingUrl": r["recording_url"]}
        for r in _rows("SELECT * FROM calls ORDER BY timestamp DESC")
    ]


def best_replay_call() -> dict | None:
    """Most recent successful call that has a transcript — the intro replays it."""
    rows = _rows(
        "SELECT * FROM calls WHERE outcome IN ('booked', 'confirmed') AND transcript != ''"
        " ORDER BY timestamp DESC LIMIT 1"
    )
    if not rows:
        return None
    r = rows[0]
    return {"callId": r["call_id"], "patientName": r["patient_name"],
            "transcript": r["transcript"], "summary": r["summary"]}


def call_stats() -> dict:
    rows = _rows("SELECT outcome, duration_seconds FROM calls")
    total = len(rows)
    recovered = sum(1 for r in rows if r["outcome"] in ("booked", "confirmed"))
    minutes = sum(r["duration_seconds"] for r in rows) // 60
    return {"totalCalls": total, "appointmentsRecovered": recovered, "minutesOnCalls": minutes}


def seed_if_empty():
    """Demo dressing per build-plan Section 08: pre-load history so the dashboard
    never opens blank. Runs once — real data accumulates from then on."""
    if _rows("SELECT id FROM calls LIMIT 1"):
        return
    now = datetime.now()
    seeds = [
        ((now - timedelta(hours=26)), "Maria Lopez", "+1 (310) 555-0184", "recall", "booked", 142,
         "Patient booked a cleaning for Tuesday at 10:00 AM."),
        ((now - timedelta(hours=22)), "James Carter", "+1 (424) 555-0231", "no-show", "callback", 67,
         "Patient asked for a callback tomorrow afternoon to reschedule."),
        ((now - timedelta(hours=3)), "Priya Shah", "+1 (213) 555-0476", "confirmation", "confirmed", 48,
         "Patient confirmed tomorrow's 2:00 PM appointment."),
    ]
    for ts, name, phone, scenario, outcome, dur, summary in seeds:
        create_call_log({
            "callId": None, "timestamp": ts.isoformat(), "patientName": name, "phone": phone,
            "scenario": scenario, "outcome": outcome, "durationSeconds": dur, "summary": summary,
        })
    create_appointment(None, "Maria Lopez", "Tuesday at 10:00 AM", None, "local", None)


init()
seed_if_empty()
