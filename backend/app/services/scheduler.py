"""Local scheduling engine — a real scheduler, not a mock.

Computes bookable slots from the practice's stored availabilities minus
already-booked appointments, validates against double-booking, and persists
patients. Implements the same interface as the NexHealth adapter so the
provider can be swapped via SCHEDULING_PROVIDER without touching routes.
"""
from datetime import datetime, timedelta

from app import db
from app.services.timeparse import slot_label_key

SLOT_MINUTES = 60  # one cleaning per hour


class SlotTakenError(Exception):
    pass


class LocalScheduler:
    name = "local"

    def _all_slots(self, start_date: str, days: int) -> list[dict]:
        """Every slot the availabilities generate, booked or not, deduped + sorted."""
        availabilities = db.list_availabilities()
        if not availabilities:
            return []
        now = datetime.now()
        try:
            start = datetime.fromisoformat(start_date)
        except ValueError:
            start = now
        # LLMs routinely pass their training-era "today" (e.g. 2023-10-25);
        # a past window would yield zero future slots — clamp to now.
        if start < now.replace(hour=0, minute=0, second=0, microsecond=0):
            start = now
        slots = []
        for offset in range(days):
            day = start + timedelta(days=offset)
            weekday = day.strftime("%A")
            for av in availabilities:
                if weekday != av["day"]:
                    continue
                begin_h, begin_m = map(int, av["beginTime"].split(":"))
                end_h, end_m = map(int, av["endTime"].split(":"))
                cursor = day.replace(hour=begin_h, minute=begin_m, second=0, microsecond=0)
                end = day.replace(hour=end_h, minute=end_m, second=0, microsecond=0)
                while cursor + timedelta(minutes=SLOT_MINUTES) <= end:
                    if cursor > now:
                        slots.append({
                            "slot": cursor.strftime("%A %B %-d at %-I:%M %p"),
                            "startTime": cursor.isoformat(),
                            "operatoryId": None,
                        })
                    cursor += timedelta(minutes=SLOT_MINUTES)
        slots.sort(key=lambda s: s["startTime"])
        seen, unique = set(), []
        for s in slots:
            if s["startTime"] not in seen:
                seen.add(s["startTime"])
                unique.append(s)
        return unique

    async def get_appointment_slots(self, start_date: str, days: int = 7, limit: int = 5) -> list[dict]:
        unavailable = db.booked_start_times() | db.blocked_start_times()
        return [s for s in self._all_slots(start_date, days) if s["startTime"] not in unavailable][:limit]

    async def find_or_create_patient(self, name: str, phone: str) -> dict:
        return db.find_patient(phone, name) or db.create_patient(name, phone)

    async def book_appointment(self, patient_id: int, start_time: str | None,
                               slot_label: str, operatory_id: str | None = None) -> dict:
        if start_time is None:
            raise SlotTakenError(f"'{slot_label}' does not match any offered slot")
        if start_time in db.booked_start_times() or start_time in db.blocked_start_times():
            raise SlotTakenError(f"Slot {slot_label} is no longer available")
        return {"id": None, "status": "booked"}

    async def resolve_start_time(self, slot_label: str) -> str | None:
        """Map a spoken slot label ("Tuesday June 16 at 10:00 AM") back to its ISO time.

        Matches against ALL generated slots — including booked ones — so a
        double-booking attempt resolves to a time and gets rejected, instead of
        resolving to nothing and slipping through validation.
        """
        candidates = self._all_slots(datetime.now().date().isoformat(), days=60)
        label = slot_label.strip().lower()
        for s in candidates:
            if s["slot"].lower() == label:
                return s["startTime"]
        for s in candidates:  # tolerate partial phrasing from the LLM
            if label in s["slot"].lower() or s["slot"].lower() in label:
                return s["startTime"]
        # last resort: Aria reads ordinals ("June seventeenth at 11 AM") that never
        # string-match the canonical "June 17 at 11:00 AM" — compare on parsed parts
        want = slot_label_key(slot_label)
        if want:
            for s in candidates:
                if slot_label_key(s["slot"]) == want:
                    return s["startTime"]
        return None

    async def create_availability(self, begin_time: str, end_time: str, days_of_week: list[str]) -> dict:
        return db.set_availability(begin_time, end_time, days_of_week)

    async def get_appointment_types(self) -> list[dict]:
        return [{"id": 1, "name": "Cleaning", "minutes": SLOT_MINUTES}]


local_scheduler = LocalScheduler()
