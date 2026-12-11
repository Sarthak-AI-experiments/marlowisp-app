# Acme Voice — Dental Voice Agent

**Aria** is an AI voice agent that phones dental patients. It brings back
overdue patients, rebooks no-shows and confirms upcoming visits. During the call
it checks the practice calendar, offers real open slots, and books the one the
patient picks. Every word of the call and every booking streams live to a
dashboard.

```
Dashboard ──▶ FastAPI ──▶ Vapi (phone or browser call)
                 ▲            │  GPT-4o-mini · Deepgram Nova-3 · ElevenLabs
                 │            ▼
     Scheduling engine ◀── tool calls (get_slots / book_appointment)
  (SQLite or NexHealth)        │
                 └── Socket.IO ──▶ live transcript, bookings, stats
```

---

## AI features

### The voice agent

| Part | Model / service | Role |
|---|---|---|
| Brain | **OpenAI GPT-4o-mini** (through Vapi) | Runs the conversation, decides when to look up slots, book or end the call |
| Ears | **Deepgram Nova-3** | Speech-to-text, with keyterm boosting |
| Voice | **ElevenLabs** ("Rachel") | Text-to-speech |
| Telephony and orchestration | **Vapi** | Phone calls, browser calls, tool calls, live transcript webhooks |

The dental names and terms that matter are boosted in the speech recogniser: the
agent's name, the patient's name and dental vocabulary such as cleaning, recall
and no-show. Names stop coming out wrong in the transcript.

### Three call playbooks

Each call type has its own opening line, goal and objection handling
(`backend/app/scenarios.py`), on top of shared rules:

| Scenario | Goal | Example handling |
|---|---|---|
| **Recall** | Book an overdue cleaning or checkup | "I'm busy" → offers a callback. "Need to check my schedule" → offers to text times |
| **No-show recovery** | Rebook a missed appointment | Leads with empathy, never guilt. Stops after two declines |
| **Confirmation** | Get a clear yes or no on an upcoming visit | Yes → confirms and ends without booking. No → reschedules |

Shared rules for every call:

- Says it is an AI in the first line, and never claims to be human.
- Short replies (two sentences at most) and two slot options at a time.
- No clinical, insurance or billing advice, and hands off to the front desk on request.
- Reads unclear dates back to the patient before searching.
- Ends the call by itself once the goal is reached.

### Tool use: the model never invents dates

- **`get_slots`**: the agent passes the patient's own words ("next week",
  "Friday afternoon", "the 22nd"). The backend turns them into a real date
  range (`services/timeparse.py`) and returns only slots that are truly open,
  phrased ready to speak. "Anything later?" pages forward from the last slot offered.
- **`book_appointment`**: finds or creates the patient (matched by phone, then
  name), checks the slot again and books it. A double booking is rejected
  (HTTP 409). It returns the confirmation line the agent must say out loud.

### Outcomes based on facts

At the end of each call, Vapi sends a report. A call is marked **booked** or
**confirmed** only if an appointment was actually written during that call.
Otherwise the summary is classed as declined, callback, no-answer or completed.
The scoreboard therefore can't be inflated by a summary that merely sounds like a booking.

### Talk to Aria in the browser

Visitors can talk to the agent live in the browser (`@vapi-ai/web`). Each
browser call costs money, so the path is protected:

1. The email address must be verified with a 6-digit code (sent through AWS SES;
   disposable domains are blocked).
2. Daily caps per email, per IP address and per device, plus a global ceiling.
3. A short-lived session token, tied to the site's own address, instead of
   exposing the Vapi public key to the browser.

The lead (practice name and email) is emailed to the team inbox.

---

## Other features

- **Scheduling engine** (`services/scheduler.py`): opening hours set in the
  dashboard become hourly bookable slots. Booked slots are excluded and
  everything persists in SQLite. Set `SCHEDULING_PROVIDER=nexhealth` to use
  the NexHealth practice-management system through the same interface instead
  ([NEXHEALTH_GUIDE.md](NEXHEALTH_GUIDE.md)).
- **Command center dashboard**: start an outbound call (pick a scenario,
  patient and phone number), watch the call status, read the transcript as it
  happens, and see an appointment feed, the call log, and availability management.
- **Live scoreboard**: appointments recovered, revenue recovered, calls made and
  success rate count up as calls happen, with a particle burst for each booking.
- **Intro film**: a narrated, scene-by-scene story (voice clips, background
  music, an animated orb character, a replay of a scripted demo call). Moving
  the mouse pauses it, and it can be skipped.
- **Microphone mode**: the orb and waveform react to real room audio through the Web Audio API.
- **Personalisation**: the practice name is a setting and is used in every call script.

---

## Tech stack

| Layer | Technology |
|---|---|
| Voice AI | **Vapi**, **OpenAI GPT-4o-mini**, **Deepgram Nova-3**, **ElevenLabs** |
| Backend | Python, **FastAPI**, **python-socketio** (Socket.IO over ASGI), httpx, Pydantic Settings, PyJWT |
| Data | **SQLite** (scheduling, calls, abuse limits), or **NexHealth** API |
| Email | **AWS SES** (boto3) |
| Frontend | **React 18**, **Vite**, **framer-motion**, `@vapi-ai/web`, socket.io-client, Web Audio API |
| Deploy | GitHub Actions → build, rsync over SSH, health check (workflow disabled until a server is set) |

```
backend/
  app/routers/    slots, book, webhook (Vapi), calls, intro, auth (email codes), admin
  app/services/   vapi client, scheduler, nexhealth adapter, timeparse, email
  app/scenarios.py  per-scenario prompts
  scripts/setup_vapi.py  creates or updates the Vapi assistant and tools
frontend/
  src/components/ command center, call panel, live transcript, orb, intro film
  public/voice/   narration and demo-call audio
```

### API

| Endpoint | Caller | Purpose |
|---|---|---|
| `GET /slots` | Vapi `get_slots` tool | Open slots for the patient's requested timing, ready to speak |
| `POST /book` | Vapi `book_appointment` tool | Find or create the patient, check and book |
| `POST /webhook` | Vapi server URL | Status, live transcript, tool calls, end-of-call report |
| `POST /call` | Dashboard | Start an outbound call |
| `POST /admin/slots`, `DELETE /admin/slots/{id}` | Dashboard | Manage availability |
| `GET /calls`, `/appointments`, `/stats`, `/health` | Dashboard | Data and counters |

Socket.IO events: `call_update`, `transcript_line`, `appointment_booked`, `call_logged`.

---

## Running locally

```bash
# backend (port 3000)
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cp .env.example .env
.venv/bin/uvicorn app.main:app --port 3000 --reload

# frontend (port 5173)
cd frontend
npm install
npm run dev
```

Open http://localhost:5173.

### Connecting Vapi

1. Fill in `backend/.env`: `VAPI_API_KEY`, `VAPI_ORG_ID`, `VAPI_PHONE_NUMBER_ID`,
   the SES credentials, `CONTACT_INBOX`, `SES_FROM`, and `ALLOWED_ORIGINS_CSV`.
2. Expose the backend to Vapi (`ngrok http 3000` in development) and set `PUBLIC_BASE_URL`.
3. Run `.venv/bin/python scripts/setup_vapi.py`. It creates or updates the
   assistant, its tools, transcript streaming and the phone-number webhook, then
   writes `VAPI_ASSISTANT_ID` to `.env`. It is safe to re-run.

---

## White-labelling

Ships with the placeholder brand **Acme Voice** on `example.com`.
`python3 scripts/rebrand.py --help` swaps the names. See [BRANDING.md](BRANDING.md)
for the logo and narration clips to replace.
