"""Vapi API client — triggers outbound calls (Section 05/08 of the build plan)."""
import httpx

from app.config import settings

BASE_URL = "https://api.vapi.ai"

# gpt-4o-mini: ~15x cheaper than gpt-4o on the LLM line, ample for Aria's
# scripted book/confirm/reschedule task. Single source of truth for both the
# base assistant (setup_vapi) and the per-call overrides.
LLM_MODEL = "gpt-4o-mini"


class VapiError(Exception):
    pass


_tool_ids_cache: list | None = None


def _assistant_tool_ids() -> list:
    """The assistant's tool IDs (get_slots, book_appointment), fetched once and
    cached. A model override REPLACES the model object, so we must re-attach the
    tools or Aria loses the ability to fetch slots / book."""
    global _tool_ids_cache
    if _tool_ids_cache is None:
        try:
            with httpx.Client(timeout=15) as client:
                r = client.get(f"{BASE_URL}/assistant/{settings.vapi_assistant_id}",
                               headers={"Authorization": f"Bearer {settings.vapi_api_key}"})
            _tool_ids_cache = (r.json().get("model", {}) or {}).get("toolIds", []) if r.status_code < 400 else []
        except httpx.HTTPError:
            _tool_ids_cache = []
    return _tool_ids_cache


def scenario_model_override(scenario: str) -> dict:
    """Full model override that keeps Vapi happy (provider+model required) AND
    preserves the assistant's tools, swapping in the per-scenario system prompt."""
    from app.scenarios import system_prompt
    return {
        "provider": "openai",
        "model": LLM_MODEL,
        "toolIds": _assistant_tool_ids(),
        # built-in hangup tool — the scripts close with "goodbye" then end the
        # call themselves instead of waiting for the patient to hang up
        "tools": [{"type": "endCall"}],
        "messages": [{"role": "system", "content": system_prompt(scenario)}],
    }


# Every domain word a call can contain, drawn from the scenario scripts (first
# messages + missions) and observed mis-hearings ("Aria"→"Adi"). Proper nouns and
# dental terms only — common English doesn't need boosting and dilutes the gain.
BASE_KEYTERMS = [
    "Aria", "Acme",
    "cleaning", "checkup", "hygiene", "dentist", "dental",
    "appointment", "reschedule", "rebook", "booked", "calendar",
    "recall", "no-show", "confirmation", "front desk",
]


def transcriber_override(patient_name: str = "", practice_name: str = "") -> dict:
    """Per-call speech-to-text tuning: nova-3 with the words this call will actually
    contain boosted as keyterms, so 'Aria' and the patient's name stop transcribing
    as soundalikes ('Adi'). smartFormat off keeps 'thirty-second' from becoming '32nd'."""
    keyterms = list(BASE_KEYTERMS)
    for name in (patient_name, practice_name):
        for word in (name or "").split():
            if len(word) > 2 and word not in keyterms:
                keyterms.append(word)
    return {
        "provider": "deepgram",
        "model": "nova-3",
        "language": "en",
        "smartFormat": False,
        "keyterm": keyterms[:24],
    }


def mint_web_token(allowed_origin: str) -> str:
    """Short-lived, origin-locked JWT for the browser Web SDK — used INSTEAD of the
    raw public key. Even if copied from the network tab it only works from our own
    origin and expires fast, so it can't be replayed from an attacker's page."""
    import time

    import jwt
    payload = {
        "orgId": settings.vapi_org_id,
        "token": {
            "tag": "public",
            "restrictions": {
                "enabled": True,
                "allowedOrigins": [allowed_origin],
                "allowedAssistantIds": [settings.vapi_assistant_id],
                "allowTransientAssistant": False,
            },
        },
        "exp": int(time.time()) + 600,  # 10 minutes
    }
    return jwt.encode(payload, settings.vapi_api_key, algorithm="HS256")


async def create_call(phone: str, patient_name: str, practice_name: str, scenario: str = "recall") -> dict:
    if not settings.vapi_api_key:
        raise VapiError("VAPI_API_KEY is not set in .env")
    if not settings.vapi_assistant_id:
        raise VapiError("VAPI_ASSISTANT_ID is not set in .env — run scripts/setup_vapi.py first")

    from app.scenarios import first_message as scenario_first
    payload = {
        "assistantId": settings.vapi_assistant_id,
        "phoneNumberId": settings.vapi_phone_number_id,
        "customer": {"number": phone, "name": patient_name},
        "assistantOverrides": {
            # per-scenario opening line + brain; {{patientName}}/{{practiceName}} are
            # filled by Vapi from variableValues below
            "firstMessage": scenario_first(scenario),
            "model": scenario_model_override(scenario),
            "transcriber": transcriber_override(patient_name, practice_name),
            "variableValues": {
                "practiceName": practice_name,
                "patientName": patient_name,
                "scenario": scenario,
            },
        },
    }
    async with httpx.AsyncClient(timeout=30) as client:
        resp = await client.post(
            f"{BASE_URL}/call",
            json=payload,
            headers={"Authorization": f"Bearer {settings.vapi_api_key}"},
        )
    if resp.status_code >= 400:
        raise VapiError(f"Vapi call failed ({resp.status_code}): {resp.text}")
    return resp.json()
