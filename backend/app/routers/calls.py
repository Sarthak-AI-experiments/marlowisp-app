"""POST /call — dashboard trigger for an outbound Vapi call."""
from datetime import datetime

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from app import db, security, store
from app.config import settings
from app.services.vapi import VapiError, create_call
from app.sockets import emit_call_update

router = APIRouter()


class CallRequest(BaseModel):
    phone: str
    patientName: str
    practiceName: str = ""
    scenario: str = "recall"  # recall | no-show | confirmation
    session: str = ""  # signed token proving the caller verified their email
    deviceId: str = ""


@router.post("/call")
async def trigger_call(body: CallRequest, request: Request):
    # gate: verified email (via session token) + daily quota before we spend money
    email = security.verify_session(body.session)
    if not email or not db.is_email_verified(email):
        raise HTTPException(status_code=401, detail="Please verify your email before placing a call.")
    ip = security.client_ip(request)
    ok, msg, meta = security.reserve_call(email, ip, body.deviceId)  # atomic: caps + record in one txn
    if not ok:
        security.raise_limit(msg, meta)

    practice = body.practiceName or db.get_setting("practice_name") or settings.practice_name
    try:
        result = await create_call(body.phone, body.patientName, practice, body.scenario)
    except VapiError as e:
        raise HTTPException(status_code=502, detail=str(e))

    store.active_call = {
        "callId": result.get("id"),
        "status": "queued",
        "patientName": body.patientName,
        "phone": body.phone,
        "scenario": body.scenario,
        "startedAt": datetime.now().isoformat(),
    }
    await emit_call_update(store.active_call)
    return {"success": True, "callId": result.get("id"), "status": result.get("status"),
            "callsRemaining": security.calls_remaining_today(email)}
