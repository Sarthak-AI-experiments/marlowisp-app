# Acme Voice — Dental Voice Agent

AI voice agent ("Aria") that calls dental patients, offers live appointment slots
mid-conversation, books in real time, and streams every word and outcome to an
immersive live dashboard.

```
Schedule admin → Vapi voice agent → FastAPI middleware → Scheduling engine (local SQLite | NexHealth) → Live command center
```

## Repo layout

| Folder | What it is |
|---|---|
| `backend/` | FastAPI middleware + SQLite scheduling engine + Socket.IO |
| `frontend/` | Immersive React dashboard — intro film, living Aria orb, live transcript, mic-reactive graphics |
| `NEXHEALTH_GUIDE.md` | How to switch the scheduling provider to NexHealth later |

## Quick start

**Backend** (port 3000):
```bash
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --port 3000 --reload
```

**Frontend** (port 5173):
```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. The experience opens with the cinematic intro
(skippable), then the Command Center.

## The scheduling engine — fully standalone

No NexHealth needed. The backend ships with a real local engine (SQLite, `data.db`):

- **Availabilities** set in the dashboard generate hourly bookable slots
- **Slots** exclude anything already booked; double-booking returns 409
- **Patients** are deduped by phone number, then name
- Everything persists across restarts

`SCHEDULING_PROVIDER=local` (default) ↔ `nexhealth` — same interface, swap via `.env`
([NEXHEALTH_GUIDE.md](NEXHEALTH_GUIDE.md)).

## Backend endpoints

| Endpoint | Caller | Purpose |
|---|---|---|
| `GET /slots` | Vapi `get_slots` tool | Next 5 open slots, voice-ready phrasing |
| `POST /book` | Vapi `book_appointment` tool | Find/create patient + validate + book |
| `POST /webhook` | Vapi server URL | Status updates, **live transcript stream**, tool calls, end-of-call report |
| `POST /call` | Dashboard | Trigger an outbound Aria call |
| `POST /admin/slots`, `DELETE /admin/slots/{id}` | Dashboard | Manage availability |
| `GET /calls` `/appointments` `/stats` `/health` | Dashboard | Data + gamified counters |

Socket.IO events: `call_update`, `transcript_line`, `appointment_booked`, `call_logged`.

## The demo experience

- **Intro film** — Scene 01 "the practice at night" (flatline, particle drift, letter-by-letter
  headline) → Scene 02 "Aria wakes up" (breathing orb). Click the brand logo to replay.
- **Living orb** — breathes when idle, quickens and ripples during calls, flashes green when
  a booking lands.
- **Go live with mic** — Web Audio API: the orb + waveform react to real room audio. Point
  the laptop mic at the call speaker during the demo and Aria's visuals move with her voice.
- **Live transcript console** — Vapi streams every line of the real conversation to the
  dashboard as it happens.
- **Gamified scoreboard** — appointments recovered, revenue recovered (+$350 floaters),
  calls made, success rate — all count up live, with a full-screen particle burst per booking.

## Vapi

Provisioned by script (idempotent):
```bash
cd backend && .venv/bin/python scripts/setup_vapi.py
```
Creates/updates the **Aria - Dental Recall** assistant (GPT-4o, ElevenLabs Rachel, Deepgram
Nova-2), the two tools, live transcript streaming, and the phone-number webhook; writes
`VAPI_ASSISTANT_ID` into `.env`. A Vapi MCP server is registered in `.mcp.json`.

**Before a real phone call:** expose the backend — `ngrok http 3000`, set `PUBLIC_BASE_URL`
in `.env`, re-run `setup_vapi.py`.
