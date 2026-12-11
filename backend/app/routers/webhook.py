"""POST /webhook — Vapi server URL.

Receives live status updates, streaming transcript fragments, function tool
calls (get_slots / book_appointment), and the end-of-call report.
"""
import json as jsonlib
from datetime import datetime

from fastapi import APIRouter, HTTPException, Request

from app import db, store
from app.sockets import emit_call_logged, emit_call_update, emit_transcript_line

router = APIRouter()

def parse_outcome(call_id: str | None, scenario: str, summary: str, ended_reason: str) -> str:
    """Outcome is grounded in facts, not summary keywords: 'booked'/'confirmed'
    only when an appointment row was actually written during this call."""
    if "no-answer" in ended_reason or "customer-did-not-answer" in ended_reason:
        return "no_answer"
    if db.appointment_for_call(call_id):
        return "confirmed" if scenario == "confirmation" else "booked"
    text = (summary or "").lower()
    if any(k in text for k in ("not interested", "declined", "do not call", "won't call again")):
        return "declined"
    if any(k in text for k in ("call back", "callback", "follow up", "better time")):
        return "callback"
    return "completed"


@router.post("/webhook")
async def vapi_webhook(request: Request):
    payload = await request.json()
    message = payload.get("message", payload)
    msg_type = message.get("type", "")

    if msg_type == "status-update":
        status = message.get("status", "")
        prev = store.active_call or {}
        store.active_call = {
            **prev,
            "callId": message.get("call", {}).get("id", prev.get("callId")),
            "status": status,
            "timestamp": datetime.now().isoformat(),
        }
        await emit_call_update(store.active_call)
        return {"received": True}

    if msg_type == "transcript":
        # Vapi streams partial fragments while someone is mid-sentence — only
        # forward finals or the dashboard fills with repeated half-lines.
        if message.get("transcriptType", "final") != "final":
            return {"received": True}
        role = "aria" if message.get("role") == "assistant" else "patient"
        await emit_transcript_line({
            "role": role,
            "text": message.get("transcript", ""),
            "callId": message.get("call", {}).get("id"),
        })
        return {"received": True}

    if msg_type == "end-of-call-report":
        call = message.get("call", {})
        customer = message.get("customer", call.get("customer", {})) or {}
        # Web (browser) calls have no phone customer — the name lives in the
        # variableValues captured before the call started.
        variables = (call.get("assistantOverrides", {}).get("variableValues", {}) or {})
        patient_name = customer.get("name") or variables.get("patientName") or "Unknown"
        summary = message.get("summary", "")
        ended_reason = message.get("endedReason", call.get("endedReason", "")) or ""
        entry = db.create_call_log({
            "callId": call.get("id"),
            "timestamp": datetime.now().isoformat(),
            "patientName": patient_name,
            "phone": customer.get("number", ""),
            "scenario": variables.get("scenario", "recall"),
            "outcome": parse_outcome(call.get("id"), variables.get("scenario", "recall"), summary, ended_reason),
            "durationSeconds": int(message.get("durationSeconds") or 0),
            "summary": summary,
            "transcript": message.get("transcript", ""),
            "recordingUrl": message.get("recordingUrl") or message.get("stereoRecordingUrl"),
        })
        store.active_call = None
        store.slot_cursors.pop(call.get("id"), None)
        await emit_call_logged(entry)
        await emit_call_update({"status": "ended", "callId": call.get("id")})
        return {"received": True}

    # Function tools (get_slots / book_appointment) post here as "tool-calls"
    if msg_type == "tool-calls":
        from app.routers.book import BookRequest, book
        from app.services.provider import get_provider

        call_id = message.get("call", {}).get("id")
        results = []
        for tc in message.get("toolCallList", message.get("toolCalls", [])):
            fn = tc.get("function", tc)
            name = fn.get("name", "")
            args = fn.get("arguments", {}) or {}
            if isinstance(args, str):
                args = jsonlib.loads(args or "{}")
            try:
                if name == "get_slots":
                    from app.services.provider import resolve_start_time
                    from app.services.timeparse import (
                        filter_time_of_day, is_pagination_request, parse_when)
                    today = datetime.now().date()
                    provider = get_provider()
                    when = args.get("when")
                    after_label = (args.get("after") or "").strip()

                    if is_pagination_request(when, bool(after_label), today):
                        # "anything after that?" — walk FORWARD past the last slot
                        # Aria offered. Cursor priority: the slot she names in
                        # `after`, else the high-water mark we recorded for this
                        # call. This is what was missing — before, every "later?"
                        # re-ran the search and handed back the same earliest times.
                        cursor = (await resolve_start_time(provider, after_label)) if after_label else None
                        cursor = cursor or store.slot_cursors.get(call_id)
                        anchor = cursor[:10] if cursor else today.isoformat()
                        pool = await provider.get_appointment_slots(anchor, days=60, limit=400)
                        later = [s for s in pool if not cursor or s["startTime"] > cursor][:5]
                        if later:
                            store.slot_cursors[call_id] = later[-1]["startTime"]
                            result = {"slots": [s["slot"] for s in later]}
                        else:
                            result = {"slots": [], "note": "Those are the last openings on "
                                      "the calendar — nothing later. Offer to have the front "
                                      "desk call with more options."}
                    else:
                        start, days, time_of_day = parse_when(when, today)
                        slots = await provider.get_appointment_slots(start, days=days, limit=40)
                        slots = filter_time_of_day(slots, time_of_day)[:5]
                        if slots:
                            store.slot_cursors[call_id] = slots[-1]["startTime"]
                            result = {"slots": [s["slot"] for s in slots]}
                        else:
                            # the requested date/window is full — offer the soonest
                            # openings ON OR AFTER what they asked for. Anchoring at
                            # `start` (not today) is the fix: offering the 17th when
                            # they asked for the 22nd is going backwards.
                            nearest = (await provider.get_appointment_slots(start, days=60, limit=40))[:3]
                            req = when or "that time"
                            if nearest:
                                store.slot_cursors[call_id] = nearest[-1]["startTime"]
                                result = {
                                    "slots": [],
                                    "note": f"No openings for '{req}'. The soonest available on "
                                            f"or after then are: {', '.join(s['slot'] for s in nearest)}. "
                                            "Offer these as alternatives.",
                                    "nearestSlots": [s["slot"] for s in nearest],
                                }
                            else:
                                result = {
                                    "slots": [],
                                    "note": f"No openings for '{req}' or anytime soon after. "
                                            "Offer to have the front desk call back with options.",
                                    "nearestSlots": [],
                                }
                elif name == "book_appointment":
                    slot = args.get("slot", "")
                    try:
                        booking = await book(BookRequest(
                            patientName=args.get("patientName", "Unknown"),
                            phone=args.get("phone", ""),
                            slot=slot,
                            callId=call_id,
                        ))
                        # Hand the model the EXACT confirmation to speak. Without
                        # this it would call book, get a bare {"success":true},
                        # and (especially on the cheaper model) jump straight to
                        # goodbye — booking the slot but never telling the patient.
                        result = {
                            **booking,
                            "say": f"Perfect, you're all set for {slot} — you'll get a text confirmation shortly.",
                            "note": "Booked successfully. Say the `say` line to the patient out loud, "
                                    "then one short goodbye, THEN call endCall. Never end the call right "
                                    "after a filler like 'one moment' — the patient must hear the confirmation.",
                        }
                    except HTTPException as e:
                        result = {
                            "success": False,
                            "say": "I'm sorry, that time was just taken. Let me find you another option.",
                            "note": f"Booking failed: {e.detail}. Tell the patient, then call get_slots "
                                    "again for alternatives — do NOT end the call.",
                            "error": str(e.detail),
                        }
                else:
                    result = {"error": f"unknown tool {name}"}
            except Exception as e:  # tool errors must reach the LLM, not 500 the webhook
                result = {"error": str(e)}
            results.append({"toolCallId": tc.get("id"), "result": jsonlib.dumps(result, default=str)})
        return {"results": results}

    return {"received": True, "ignored": msg_type}
