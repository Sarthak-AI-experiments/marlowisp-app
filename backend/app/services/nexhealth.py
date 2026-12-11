"""NexHealth API client (Section 07 of the build plan).

All calls go to https://nexhealth.info with a bearer token obtained by exchanging
the API key at POST /authenticates. The token is cached and refreshed on 401.

Selected via SCHEDULING_PROVIDER=nexhealth; same interface as the local
scheduling engine in scheduler.py.
"""
from datetime import datetime

import httpx

from app.config import settings

BASE_URL = "https://nexhealth.info"


class NexHealthError(Exception):
    pass


class NexHealthClient:
    name = "nexhealth"

    def __init__(self):
        self._token: str | None = None

    async def _authenticate(self) -> str:
        async with httpx.AsyncClient() as client:
            resp = await client.post(
                f"{BASE_URL}/authenticates",
                headers={
                    "Authorization": settings.nexhealth_api_key,
                    "Nex-Api-Version": "v2",
                    "Accept": "application/vnd.Nexhealth+json;version=2",
                },
            )
        if resp.status_code != 200:
            raise NexHealthError(f"NexHealth auth failed ({resp.status_code}): {resp.text}")
        self._token = resp.json()["data"]["token"]
        return self._token

    async def _request(self, method: str, path: str, *, params: dict | None = None, json: dict | None = None) -> dict:
        if not self._token:
            await self._authenticate()
        headers = {
            "Authorization": f"Bearer {self._token}",
            "Accept": "application/vnd.Nexhealth+json;version=2",
        }
        async with httpx.AsyncClient(timeout=20) as client:
            resp = await client.request(method, f"{BASE_URL}{path}", params=params, json=json, headers=headers)
            if resp.status_code == 401:  # token expired — re-auth once and retry
                await self._authenticate()
                headers["Authorization"] = f"Bearer {self._token}"
                resp = await client.request(method, f"{BASE_URL}{path}", params=params, json=json, headers=headers)
        if resp.status_code >= 400:
            raise NexHealthError(f"NexHealth {method} {path} failed ({resp.status_code}): {resp.text}")
        return resp.json()

    # ── Slots ─────────────────────────────────────────────────────────

    async def get_appointment_slots(self, start_date: str, days: int = 7, limit: int = 5) -> list[dict]:
        """Returns [{ "slot": "Tuesday June 17 at 10:00 AM", "startTime": ISO }, ...]"""
        data = await self._request(
            "GET",
            "/appointment_slots",
            params={
                "subdomain": settings.nexhealth_subdomain,
                "start_date": start_date,
                "days": days,
                "lids[]": settings.nexhealth_location_id,
                "pids[]": settings.nexhealth_provider_id,
            },
        )
        slots = []
        for entry in data.get("data", []):
            for s in entry.get("slots", []) if "slots" in entry else [entry]:
                time_str = s.get("time")
                if not time_str:
                    continue
                dt = datetime.fromisoformat(time_str.replace("Z", "+00:00"))
                slots.append({
                    "slot": dt.strftime("%A %B %-d at %-I:%M %p"),
                    "startTime": time_str,
                    "operatoryId": s.get("operatory_id"),
                })
                if len(slots) >= limit:
                    return slots
        return slots

    # ── Patients ──────────────────────────────────────────────────────

    async def find_or_create_patient(self, name: str, phone: str) -> dict:
        found = await self._request(
            "GET",
            "/patients",
            params={
                "subdomain": settings.nexhealth_subdomain,
                "location_id": settings.nexhealth_location_id,
                "search_term": phone or name,
            },
        )
        patients = found.get("data", {}).get("patients", found.get("data", []))
        if patients:
            return patients[0]
        parts = name.split(maxsplit=1)
        created = await self._request(
            "POST",
            "/patients",
            params={"subdomain": settings.nexhealth_subdomain, "location_id": settings.nexhealth_location_id},
            json={
                "patient": {
                    "first_name": parts[0],
                    "last_name": parts[1] if len(parts) > 1 else "Patient",
                    "bio": {"cell_phone": phone},
                },
                "provider": {"provider_id": int(settings.nexhealth_provider_id)},
            },
        )
        data = created.get("data", {})
        return data.get("user", data)

    # ── Appointments ──────────────────────────────────────────────────

    async def book_appointment(self, patient_id: int, start_time: str | None,
                               slot_label: str = "", operatory_id: str | None = None) -> dict:
        if not start_time:
            raise NexHealthError(f"Could not resolve start time for slot '{slot_label}'")
        body = {
            "appt": {
                "patient_id": patient_id,
                "provider_id": int(settings.nexhealth_provider_id),
                "start_time": start_time,
                "appointment_type_id": int(settings.nexhealth_appointment_type_id),
            }
        }
        if operatory_id:
            body["appt"]["operatory_id"] = operatory_id
        data = await self._request(
            "POST",
            "/appointments",
            params={
                "subdomain": settings.nexhealth_subdomain,
                "location_id": settings.nexhealth_location_id,
                "notify_patient": "false",
            },
            json=body,
        )
        return data.get("data", {}).get("appt", data.get("data", data))

    # ── Availabilities (admin panel) ──────────────────────────────────

    async def create_availability(self, begin_time: str, end_time: str, days_of_week: list[str]) -> dict:
        data = await self._request(
            "POST",
            "/availabilities",
            params={"subdomain": settings.nexhealth_subdomain},
            json={
                "availability": {
                    "provider_id": int(settings.nexhealth_provider_id),
                    "location_id": int(settings.nexhealth_location_id),
                    "begin_time": begin_time,
                    "end_time": end_time,
                    "days": days_of_week,
                    "appointment_type_ids": [int(settings.nexhealth_appointment_type_id)]
                    if settings.nexhealth_appointment_type_id else [],
                }
            },
        )
        return data.get("data", data)

    async def get_appointment_types(self) -> list[dict]:
        data = await self._request(
            "GET", "/appointment_types", params={"subdomain": settings.nexhealth_subdomain}
        )
        return data.get("data", [])


nexhealth = NexHealthClient()
