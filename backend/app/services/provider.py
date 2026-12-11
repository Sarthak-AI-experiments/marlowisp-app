"""Scheduling provider selection.

SCHEDULING_PROVIDER=local     → SQLite scheduling engine (default, fully self-contained)
SCHEDULING_PROVIDER=nexhealth → NexHealth sandbox/production (requires NEXHEALTH_* env)
"""
from datetime import datetime

from app.config import settings
from app.services.nexhealth import nexhealth
from app.services.scheduler import local_scheduler


def get_provider():
    if settings.scheduling_provider == "nexhealth":
        return nexhealth
    return local_scheduler


async def resolve_start_time(provider, slot_label: str) -> str | None:
    """Map a spoken slot label back to its ISO start time on any provider."""
    if hasattr(provider, "resolve_start_time"):
        return await provider.resolve_start_time(slot_label)
    candidates = await provider.get_appointment_slots(datetime.now().date().isoformat(), days=30, limit=200)
    label = slot_label.strip().lower()
    for s in candidates:
        if s["slot"].lower() == label:
            return s["startTime"]
    for s in candidates:
        if label in s["slot"].lower() or s["slot"].lower() in label:
            return s["startTime"]
    return None
