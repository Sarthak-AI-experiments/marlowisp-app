"""Email verification + web-call session tokens (abuse protection)."""
import re

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from app import db, security
from app.config import settings
from app.disposable_domains import is_disposable
from app.services.email import (
    EmailError, send_contact_notification, send_lead_notification, send_verification_code)

router = APIRouter()
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class ContactBody(BaseModel):
    name: str
    email: str
    company: str = ""
    message: str = ""


@router.post("/contact")
async def contact(body: ContactBody, request: Request):
    name = body.name.strip()[:120]
    email = security.normalize_email(body.email)
    if not name or not EMAIL_RE.match(email):
        raise HTTPException(status_code=400, detail="Please add your name and a valid email.")
    ip = security.client_ip(request)
    # light anti-spam: a few submissions per network per day
    if db.count_usage("contact", security._day_ago(), ip=ip) >= 8:
        raise HTTPException(status_code=429, detail="Thanks — we've got your messages. We'll be in touch.")
    lead = db.create_contact(name, email, body.company.strip()[:120], body.message.strip()[:2000], ip)
    db.record_usage("contact", email, ip)
    send_contact_notification(lead)
    return {"ok": True}


class EmailBody(BaseModel):
    email: str
    practiceName: str = ""
    deviceId: str = ""  # browser fingerprint hash — limits farming via fresh emails


class ConfirmBody(BaseModel):
    email: str
    code: str


@router.post("/verify/request")
async def request_code(body: EmailBody, request: Request):
    email = security.normalize_email(body.email)
    if not EMAIL_RE.match(email):
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    if is_disposable(email):
        raise HTTPException(status_code=400,
                            detail="Please use your real practice email — temporary inboxes aren't accepted.")
    ip = security.client_ip(request)
    # device cap: one browser can't farm endless codes by swapping emails (team domains exempt)
    ok, msg = security.can_send_code(ip, body.deviceId, email)
    if not ok:
        raise HTTPException(status_code=429, detail=msg)
    # capture the prospect (practice name + email) the moment they ask for a code
    # and forward it to BD by email — only on a first-time lead, so code resends
    # don't spam the inbox
    lead, is_new = db.record_lead(email, body.practiceName, ip)
    if is_new:
        send_lead_notification(lead)
    try:
        code = security.issue_code(email, ip, body.deviceId)
    except ValueError as e:
        raise HTTPException(status_code=429, detail=str(e))
    try:
        send_verification_code(email, code, body.practiceName or None)
    except EmailError:
        raise HTTPException(status_code=502, detail="Couldn't send the email just now. Please try again.")
    return {"sent": True}


@router.post("/verify/confirm")
async def confirm_code(body: ConfirmBody, request: Request):
    email = security.normalize_email(body.email)
    ok, msg = security.check_code(email, body.code)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    # verified — hand back a short-lived session for the browser web-call path
    return {"verified": True, "session": security.mint_session(email)}


class SessionBody(BaseModel):
    session: str
    deviceId: str = ""
    scenario: str = "recall"
    patientName: str = ""


@router.post("/session/vapi")
async def vapi_web_session(body: SessionBody, request: Request):
    """Exchange a valid session token for the Vapi web-call config — but only
    after the quota check, so this path is no longer a free key handout."""
    email = security.verify_session(body.session)
    if not email or not db.is_email_verified(email):
        raise HTTPException(status_code=401, detail="Your session expired. Please verify your email again.")
    ip = security.client_ip(request)
    ok, msg, meta = security.reserve_call(email, ip, body.deviceId)  # atomic caps + record; a web call is billable
    if not ok:
        security.raise_limit(msg, meta)
    # origin-locked, 10-min JWT instead of the raw public key — copying it from the
    # network tab is useless from any other origin, and it can't outlive the session.
    from app.services.vapi import mint_web_token, scenario_model_override, transcriber_override
    from app.scenarios import first_message
    practice = db.get_setting("practice_name") or settings.practice_name
    # lock the Vapi JWT to the host this request actually came from (so calls work
    # from one. / aria. / xai. alike), but only if it's an allowed origin
    req_origin = request.headers.get("origin") or ""
    if settings.app_env == "production":
        origin = req_origin if req_origin in settings.allowed_origins else settings.allowed_origins[0]
    else:
        origin = req_origin or "*"
    # the browser call gets the SAME per-scenario brain + opening line as a phone call
    overrides = {
        "firstMessage": first_message(body.scenario),
        "model": scenario_model_override(body.scenario),
        "transcriber": transcriber_override(body.patientName, practice),
        "variableValues": {
            "practiceName": practice,
            "patientName": body.patientName or "there",
            "scenario": body.scenario,
        },
    }
    return {
        "vapiToken": mint_web_token(origin),
        "vapiAssistantId": settings.vapi_assistant_id,
        "practiceName": practice,
        "assistantOverrides": overrides,
        "callsRemaining": security.calls_remaining_today(email),
    }
