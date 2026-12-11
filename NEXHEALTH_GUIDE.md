# NexHealth Integration Guide — Acme Voice Dental

Step-by-step guide to go from sandbox signup to live appointments syncing into Open Dental.
The backend runs on its own local scheduling engine (SQLite) until you do this — to switch,
fill in 5 values in `backend/.env` and set `SCHEDULING_PROVIDER=nexhealth`.

---

## 1. Get sandbox access

1. Go to **developers.nexhealth.com** → create an account → request sandbox access.
2. Your account comes with a **demo institution and location** pre-configured.
3. In the portal go to **API Keys** → generate a **sandbox API key**.
4. Note your **subdomain** (visible in the sandbox dashboard URL / settings).

## 2. Authentication (handled automatically by the backend)

Every call to `nexhealth.info` needs a short-lived bearer token, obtained by exchanging
your API key:

```
POST https://nexhealth.info/authenticates
Headers:
  Authorization: YOUR_NEXHEALTH_API_KEY        ← raw key, NO "Bearer" prefix
  Nex-Api-Version: v2
  Accept: application/vnd.Nexhealth+json;version=2

Response: { "data": { "token": "eyJhbGciOi..." } }
```

The backend (`app/services/nexhealth.py`) does this on first request, caches the token,
and **re-authenticates automatically on 401** — you never manage tokens by hand.
Put only the API key in `.env` as `NEXHEALTH_API_KEY`.

All subsequent calls use:
```
Authorization: Bearer THE_TOKEN
Accept: application/vnd.Nexhealth+json;version=2
```

## 3. Find your IDs

With the token (use curl or the portal's API explorer):

**Locations** → gives you `NEXHEALTH_LOCATION_ID`
```
GET https://nexhealth.info/locations?subdomain=YOUR_SUBDOMAIN
```

**Providers** → gives you `NEXHEALTH_PROVIDER_ID`
```
GET https://nexhealth.info/providers?subdomain=YOUR_SUBDOMAIN&location_id=LOCATION_ID
```

**Appointment types** → gives you `NEXHEALTH_APPOINTMENT_TYPE_ID` (pick "Cleaning")
```
GET https://nexhealth.info/appointment_types?subdomain=YOUR_SUBDOMAIN
```
(Mock-mode shortcut: hit our backend's `GET /health` then call
`nexhealth.get_appointment_types()` once live to list them.)

## 4. The five endpoints the backend calls

### 4.1 Create provider availability — from the dashboard's Availability Manager
```
POST https://nexhealth.info/availabilities?subdomain=SUBDOMAIN
Body: {
  "availability": {
    "provider_id": PROVIDER_ID,
    "location_id": LOCATION_ID,
    "begin_time": "09:00",
    "end_time": "17:00",
    "days": ["Monday", "Tuesday", "Thursday"],
    "appointment_type_ids": [CLEANING_TYPE_ID]
  }
}
```
Wired to: `POST /admin/slots` in our backend.

### 4.2 Get available slots — fired by Aria's `get_slots` tool mid-call
```
GET https://nexhealth.info/appointment_slots
    ?subdomain=SUBDOMAIN&start_date=2026-06-15&days=7
    &lids[]=LOCATION_ID&pids[]=PROVIDER_ID

Response: { "data": [{ "slots": [{ "time": "2026-06-17T10:00:00Z", "operatory_id": ... }] }] }
```
Wired to: `GET /slots` in our backend (filters to the next 5, formats as
"Tuesday June 17 at 10:00 AM" for the voice agent).

### 4.3 Look up existing patient — always before creating one (avoids PMS duplicates)
```
GET https://nexhealth.info/patients
    ?subdomain=SUBDOMAIN&location_id=LOCATION_ID&search_term=PHONE_OR_NAME
```

### 4.4 Create patient (only if not found)
```
POST https://nexhealth.info/patients?subdomain=SUBDOMAIN&location_id=LOCATION_ID
Body: {
  "patient": { "first_name": "...", "last_name": "...", "bio": { "cell_phone": "+1..." } },
  "provider": { "provider_id": PROVIDER_ID }
}
```
4.3 + 4.4 wired to: `find_or_create_patient()` inside `POST /book`.

### 4.5 Book the appointment — the write that syncs to Open Dental
```
POST https://nexhealth.info/appointments
    ?subdomain=SUBDOMAIN&location_id=LOCATION_ID&notify_patient=false
Body: {
  "appt": {
    "patient_id": PATIENT_ID,
    "provider_id": PROVIDER_ID,
    "start_time": "2026-06-17T10:00:00Z",
    "appointment_type_id": CLEANING_TYPE_ID,
    "operatory_id": OPERATORY_ID          ← optional, comes back with each slot
  }
}

Response: { "data": { "appt": { "id": ..., "start_time": ..., "status": "pending" } } }
```
Wired to: `POST /book`. The NexHealth Synchronizer writes it into Open Dental within seconds.

## 5. Open Dental + Synchronizer (for the live PMS demo)

1. Download the Open Dental trial from **opendental.com/downloads** (Windows only —
   use a free Azure B1s Windows VM if you don't have a Windows machine).
2. In the NexHealth Developer Portal → your sandbox → **Create new sync** → select
   **Open Dental** → copy the **product key**.
3. Download the **NexHealth Synchronizer**, install it on the same machine as Open Dental,
   and enter the product key.
4. Verify with `GET /patients` — if synthetic patients come back, the sync is live.

## 6. Going live — checklist

1. Fill in `backend/.env`:
   ```
   NEXHEALTH_API_KEY=...
   NEXHEALTH_SUBDOMAIN=...
   NEXHEALTH_LOCATION_ID=...
   NEXHEALTH_PROVIDER_ID=...
   NEXHEALTH_APPOINTMENT_TYPE_ID=...
   SCHEDULING_PROVIDER=nexhealth
   ```
2. Restart the backend. `GET /health` should now report `"schedulingProvider": "nexhealth"`.
3. Smoke test: `curl "localhost:3000/slots?days=7"` → should return real sandbox slots
   (set availability first via the dashboard if empty).
4. Expose the backend publicly (ngrok for a quick demo, Railway for stable):
   ```
   ngrok http 3000
   ```
   then set `PUBLIC_BASE_URL=https://xxxx.ngrok.app` in `.env` and re-run
   `python3 scripts/setup_vapi.py` — it patches the Vapi tools + webhook to the new URL.
5. Trigger a call from the dashboard. Aria fetches real slots, books a real appointment,
   and the Synchronizer writes it into Open Dental.

## 7. Gotchas

- **401 mid-demo** → token expired; the client auto-re-auths, no action needed.
- **Empty `appointment_slots`** → no availabilities set for that provider/location, or the
  date range falls outside them. Set availability in the dashboard first.
- **`notify_patient=false`** is set on bookings so the sandbox doesn't text test patients.
- The `Accept: application/vnd.Nexhealth+json;version=2` header is required on every call —
  already included in the client.
- Slot `time` values come back in UTC — the backend formats them; for production, convert
  to the practice's timezone before reading them to a patient.
