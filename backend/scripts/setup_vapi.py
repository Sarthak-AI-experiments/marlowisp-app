"""Provision the Vapi side of the demo (Section 05 of the build plan).

Creates (or updates, if re-run) the "Aria - Dental Recall" assistant with:
  - ElevenLabs Rachel voice, GPT-4o, Deepgram Nova-2
  - get_slots + book_appointment function tools pointing at PUBLIC_BASE_URL/webhook
  - end-of-call-report + status-update server messages to PUBLIC_BASE_URL/webhook
Then writes the assistant id back into .env and sets the phone number's server URL.

Idempotent — safe to re-run after changing PUBLIC_BASE_URL (e.g. once ngrok is up).

Usage:  cd backend && python3 scripts/setup_vapi.py
"""
import re
import sys
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.config import settings  # noqa: E402
from app.scenarios import first_message as _scenario_first  # noqa: E402
from app.scenarios import system_prompt as _scenario_prompt  # noqa: E402
from app.services.vapi import BASE_KEYTERMS as _base_keyterms  # noqa: E402
from app.services.vapi import LLM_MODEL as _llm_model  # noqa: E402

BASE = "https://api.vapi.ai"
HEADERS = {"Authorization": f"Bearer {settings.vapi_api_key}"}
ASSISTANT_NAME = "Aria - Dental Recall"
WEBHOOK_URL = f"{settings.public_base_url}/webhook"

# baseline brain = recall playbook; every call overrides prompt + first message
# per scenario (see app/scenarios.py — single source of truth)
SYSTEM_PROMPT = _scenario_prompt("recall")

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "get_slots",
            # No date parameter on purpose: the LLM's idea of "today" can be years
            # stale — it relays the patient's words and the backend owns the calendar.
            "description": "Fetches the practice's available appointment slots. Pass the patient's own timing words in `when`; the schedule system resolves real dates. If the patient asks for times LATER than the ones you just offered, call again with `after` set to the last slot you read out.",
            "parameters": {
                "type": "object",
                "properties": {
                    "when": {
                        "type": "string",
                        "description": "The patient's timing words, verbatim: 'next week', 'tomorrow afternoon', 'Friday', 'the 22nd', 'next month'. Omit for the soonest available.",
                    },
                    "after": {
                        "type": "string",
                        "description": "To get times LATER than the ones you already offered (patient says 'anything after that?', 'later?', 'what else?'), pass the LAST slot you read out, exactly as you said it, e.g. 'Wednesday June 17 at 11 AM'. Leave empty otherwise.",
                    },
                },
            },
        },
        "server": {"url": WEBHOOK_URL},
    },
    {
        "type": "function",
        "function": {
            "name": "book_appointment",
            "description": "Books an appointment for the patient in the confirmed slot",
            "parameters": {
                "type": "object",
                "properties": {
                    "patientName": {"type": "string", "description": "Patient full name"},
                    "phone": {"type": "string", "description": "Patient phone number"},
                    "slot": {"type": "string", "description": "The confirmed slot exactly as read to the patient"},
                },
                "required": ["patientName", "slot"],
            },
        },
        "server": {"url": WEBHOOK_URL},
    },
]


def fail(resp: httpx.Response, what: str):
    print(f"ERROR {what}: {resp.status_code} {resp.text}")
    sys.exit(1)


def ensure_tools(client: httpx.Client) -> list[str]:
    resp = client.get(f"{BASE}/tool", headers=HEADERS)
    if resp.status_code >= 400:
        fail(resp, "listing tools")
    existing = {t.get("function", {}).get("name"): t for t in resp.json()}
    ids = []
    for tool in TOOLS:
        name = tool["function"]["name"]
        if name in existing:
            tid = existing[name]["id"]
            r = client.patch(f"{BASE}/tool/{tid}", headers=HEADERS,
                             json={"function": tool["function"], "server": tool["server"]})
            if r.status_code >= 400:
                fail(r, f"updating tool {name}")
            print(f"  updated tool {name} ({tid})")
        else:
            r = client.post(f"{BASE}/tool", headers=HEADERS, json=tool)
            if r.status_code >= 400:
                fail(r, f"creating tool {name}")
            tid = r.json()["id"]
            print(f"  created tool {name} ({tid})")
        ids.append(tid)
    return ids


def ensure_assistant(client: httpx.Client, tool_ids: list[str]) -> str:
    payload = {
        "name": ASSISTANT_NAME,
        "firstMessage": _scenario_first("recall"),
        "model": {
            "provider": "openai",
            "model": _llm_model,  # gpt-4o-mini — far cheaper, ample for the task
            "messages": [{"role": "system", "content": SYSTEM_PROMPT}],
            "toolIds": tool_ids,
            "tools": [{"type": "endCall"}],  # Aria hangs up after the goodbye
        },
        "voice": {"provider": "11labs", "voiceId": "21m00Tcm4TlvDq8ikWAM"},  # Rachel
        # nova-3 + keyterm boosting: the transcriber learns the words that matter
        # ("Aria" was being heard as "Adi"); smartFormat off so "thirty-second"
        # stops becoming "32nd". Per-call overrides add patient + practice names.
        "transcriber": {
            "provider": "deepgram",
            "model": "nova-3",
            "language": "en",
            "smartFormat": False,
            "keyterm": _base_keyterms,
        },
        # filters noise on the patient's side so background sounds stop turning
        # into phantom words ("logo, looks for")
        "backgroundDenoisingEnabled": True,
        # cap call length and cut dead air: a booking call is ~1-2 min, and an
        # abandoned/confused call shouldn't bill the full window
        "maxDurationSeconds": 150,
        "silenceTimeoutSeconds": 20,
        "endCallPhrases": ["goodbye", "thank you bye", "I'll call you back"],
        "backgroundSound": "office",
        "server": {"url": WEBHOOK_URL},
        "serverMessages": ["end-of-call-report", "status-update", "transcript"],
        # the summary is a separate analysis pass — tell it to name the agent "Aria"
        "analysisPlan": {
            "summaryPrompt": (
                "You are summarizing a phone call made by Aria, an AI voice assistant for a dental "
                "practice. Write 1–2 sentences in the past tense. Always refer to the assistant as "
                "\"Aria\" (never \"an AI assistant\", \"the assistant\", or the practice name as the caller). "
                "State what Aria did and the outcome — e.g. \"Aria booked Sarah for a cleaning on "
                "Tuesday at 10 AM.\" or \"Aria offered times but the patient asked to be called back.\""
            ),
        },
    }
    resp = client.get(f"{BASE}/assistant", headers=HEADERS)
    if resp.status_code >= 400:
        fail(resp, "listing assistants")
    match = next((a for a in resp.json() if a.get("name") == ASSISTANT_NAME), None)
    if match:
        r = client.patch(f"{BASE}/assistant/{match['id']}", headers=HEADERS, json=payload)
        if r.status_code >= 400:
            fail(r, "updating assistant")
        print(f"  updated assistant {ASSISTANT_NAME} ({match['id']})")
        return match["id"]
    r = client.post(f"{BASE}/assistant", headers=HEADERS, json=payload)
    if r.status_code >= 400:
        fail(r, "creating assistant")
    aid = r.json()["id"]
    print(f"  created assistant {ASSISTANT_NAME} ({aid})")
    return aid


def set_phone_server_url(client: httpx.Client):
    pid = settings.vapi_phone_number_id
    r = client.patch(f"{BASE}/phone-number/{pid}", headers=HEADERS, json={"server": {"url": WEBHOOK_URL}})
    if r.status_code >= 400:
        print(f"  WARNING: could not set server URL on phone number {pid}: {r.status_code} {r.text}")
    else:
        print(f"  phone number {pid} server URL → {WEBHOOK_URL}")


def write_assistant_id_to_env(assistant_id: str):
    env_path = Path(__file__).resolve().parents[1] / ".env"
    text = env_path.read_text()
    text = re.sub(r"^VAPI_ASSISTANT_ID=.*$", f"VAPI_ASSISTANT_ID={assistant_id}", text, flags=re.M)
    env_path.write_text(text)
    print(f"  wrote VAPI_ASSISTANT_ID to {env_path}")


def main():
    if not settings.vapi_api_key:
        print("VAPI_API_KEY missing in .env")
        sys.exit(1)
    if "localhost" in settings.public_base_url:
        print("NOTE: PUBLIC_BASE_URL is localhost — Vapi cannot reach your tools/webhook until you")
        print("      set it to an ngrok or Railway URL and re-run this script.\n")
    with httpx.Client(timeout=30) as client:
        print("Ensuring tools...")
        tool_ids = ensure_tools(client)
        print("Ensuring assistant...")
        assistant_id = ensure_assistant(client, tool_ids)
        print("Configuring phone number...")
        set_phone_server_url(client)
        write_assistant_id_to_env(assistant_id)
    print(f"\nDone. Assistant ID: {assistant_id}")


if __name__ == "__main__":
    main()
