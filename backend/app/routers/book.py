"""POST /book — called by Vapi when the patient confirms a slot.

Looks up / creates the patient, validates the slot against the scheduling
provider, persists the appointment, and pushes it to the dashboard.
"""
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app import db
from app.services.provider import get_provider, resolve_start_time
from app.services.scheduler import SlotTakenError
from app.sockets import emit_appointment_booked

router = APIRouter()


class BookRequest(BaseModel):
    patientName: str
    phone: str = ""
    slot: str
    startTime: str | None = None  # ISO time when the LLM passes it through
    operatoryId: str | None = None
    callId: str | None = None  # ties the booking to the Vapi call that made it


@router.post("/book")
async def book(body: BookRequest):
    provider = get_provider()
    patient = await provider.find_or_create_patient(body.patientName, body.phone)

    start_time = body.startTime or await resolve_start_time(provider, body.slot)
    try:
        external = await provider.book_appointment(
            patient["id"], start_time, slot_label=body.slot, operatory_id=body.operatoryId
        )
    except SlotTakenError as e:
        raise HTTPException(status_code=409, detail=str(e))

    entry = db.create_appointment(
        patient_id=patient["id"],
        patient_name=body.patientName,
        slot_label=body.slot,
        start_time=start_time,
        source=provider.name,
        external_id=str(external.get("id")) if external.get("id") else None,
        call_id=body.callId,
    )
    await emit_appointment_booked(entry)
    return {"success": True, "appointmentId": entry["id"], "slot": body.slot}
