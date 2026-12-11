"""GET /slots — called by Vapi mid-conversation via the get_slots tool."""
from datetime import date

from fastapi import APIRouter, Query

from app.services.provider import get_provider
from app.services.timeparse import filter_time_of_day, parse_when

router = APIRouter()


@router.get("/slots")
async def get_slots(
    when: str | None = Query(default=None, description="Patient phrasing: 'next week', 'Friday afternoon'…"),
    date_param: str | None = Query(default=None, alias="date"),
    days: int | None = Query(default=None, ge=1, le=30),
    limit: int = Query(default=5, ge=1, le=60),  # dashboard asks for more; Aria's tool uses 5
):
    today = date.today()
    if when:
        start, window, time_of_day = parse_when(when, today)
    else:
        start = date_param or today.isoformat()
        if start < today.isoformat():  # LLM-supplied dates can be years stale
            start = today.isoformat()
        window, time_of_day = days or 14, None
    slots = await get_provider().get_appointment_slots(start, days=window, limit=120)
    return {"slots": filter_time_of_day(slots, time_of_day)[:limit]}
