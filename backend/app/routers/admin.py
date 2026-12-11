"""Admin panel + dashboard data endpoints."""
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app import db
from app.config import settings
from app.services.provider import get_provider

router = APIRouter()

# Avg production value of one recovered appointment — drives the revenue counter
AVG_PRODUCTION_PER_APPOINTMENT = 350


class AvailabilityRequest(BaseModel):
    beginTime: str  # "09:00"
    endTime: str    # "17:00"
    daysOfWeek: list[str]  # ["Monday", "Tuesday"]


@router.post("/admin/slots")
async def create_availability(body: AvailabilityRequest):
    provider = get_provider()
    if provider.name == "nexhealth":
        # write to the PMS first, then mirror locally for the dashboard
        await provider.create_availability(body.beginTime, body.endTime, body.daysOfWeek)
        db.set_availability(body.beginTime, body.endTime, body.daysOfWeek)
    else:
        await provider.create_availability(body.beginTime, body.endTime, body.daysOfWeek)
    return {"success": True, "availabilities": db.list_availabilities()}


@router.get("/admin/slots")
async def list_availabilities():
    return {"availabilities": db.list_availabilities()}


@router.delete("/admin/slots/{day}")
async def delete_availability(day: str):
    if not db.remove_availability_day(day):
        raise HTTPException(status_code=404, detail="No open hours for that day")
    return {"success": True}


class BlockSlotRequest(BaseModel):
    startTime: str


@router.post("/admin/blocked-slots")
async def block_slot(body: BlockSlotRequest):
    db.block_slot(body.startTime)
    return {"success": True, "blockedCount": len(db.blocked_start_times())}


@router.delete("/admin/blocked-slots")
async def unblock_all():
    removed = db.unblock_all_slots()
    return {"success": True, "restored": removed}


@router.get("/blocked-count")
async def blocked_count():
    return {"blockedCount": len(db.blocked_start_times())}


@router.get("/calls")
async def list_calls():
    return {"calls": db.list_calls()}


@router.get("/appointments")
async def list_appointments():
    return {"appointments": db.list_appointments()}


@router.get("/stats")
async def stats():
    s = db.call_stats()
    return {
        **s,
        "revenueRecovered": s["appointmentsRecovered"] * AVG_PRODUCTION_PER_APPOINTMENT,
        "successRate": round(s["appointmentsRecovered"] / s["totalCalls"] * 100) if s["totalCalls"] else 0,
    }


@router.get("/health")
async def health():
    return {
        "status": "ok",
        "schedulingProvider": settings.scheduling_provider,
        "practiceName": db.get_setting("practice_name") or settings.practice_name,
        "vapiConfigured": bool(settings.vapi_api_key and settings.vapi_assistant_id),
        # NOTE: the Vapi web-call config is intentionally NOT exposed here anymore.
        # The browser must verify an email and exchange a session token at
        # POST /session/vapi — otherwise the public key is a free call generator.
    }
