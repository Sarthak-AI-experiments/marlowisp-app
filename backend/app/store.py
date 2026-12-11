"""Ephemeral runtime state. Persistent data (appointments, calls, availabilities,
patients) lives in app.db (SQLite)."""

active_call: dict | None = None

# Per-call pagination cursor: the latest slot start-time (ISO) Aria has already
# offered on a given call, so "any times after that?" can advance forward instead
# of re-offering the same earliest openings. Keyed by Vapi call id.
slot_cursors: dict[str, str] = {}
