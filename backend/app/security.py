"""Abuse protection for the paid call paths.

Layers:
  1. Email verification — a call needs a verified email (6-digit code via SES).
  2. Daily call caps — per verified email, per IP, and a global ceiling, so
     neither a fresh-inbox nor a fresh-IP attacker gets unlimited calls.
  3. Session tokens — the browser "Talk to Aria" path no longer leaks the raw
     Vapi public key; it must mint a short-lived token here first, which is
     itself gated by verification + the same caps.

All state is in SQLite (app.db) — no extra infra.
"""
import hashlib
import hmac
import secrets
import time
from datetime import datetime, timedelta

from fastapi import Request

from app import db
from app.config import settings

CODE_TTL = timedelta(minutes=10)
RESEND_COOLDOWN = timedelta(seconds=30)
MAX_CODE_ATTEMPTS = 5
MAX_CODES_PER_IP_PER_DAY = 15  # stops using us as a free email-spam cannon

# token signing secret — stable per process; persisted so restarts don't void tokens
_SECRET = None


def _secret() -> str:
    global _SECRET
    if _SECRET is None:
        _SECRET = db.get_setting("session_secret")
        if not _SECRET:
            _SECRET = secrets.token_hex(32)
            db.set_setting("session_secret", _SECRET)
    return _SECRET


def client_ip(request: Request) -> str:
    # nginx sets X-Forwarded-For; take the first hop
    xff = request.headers.get("x-forwarded-for")
    if xff:
        return xff.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def normalize_email(email: str) -> str:
    return (email or "").strip().lower()


# internal team domains — still verify the email, but skip all demo abuse caps
INTERNAL_DOMAINS = ("example.com",)


def is_internal(email: str) -> bool:
    domain = normalize_email(email).rsplit("@", 1)[-1]
    return domain in INTERNAL_DOMAINS


def _day_ago() -> str:
    return (datetime.now() - timedelta(days=1)).isoformat()


def _minutes_ago(n: int) -> str:
    return (datetime.now() - timedelta(minutes=n)).isoformat()


# burst limits — stop rapid-fire scripting / token replay races even within the daily cap
MAX_CALLS_PER_EMAIL_PER_MIN = 1
MAX_CALLS_PER_IP_PER_5MIN = 3
MAX_CALLS_GLOBAL_PER_MIN = 8


# ── verification ──────────────────────────────────────────────────────

MAX_CODES_PER_DEVICE_PER_DAY = 6


def can_send_code(ip: str, device_id: str = "", email: str = "") -> tuple[bool, str]:
    if email and is_internal(email):
        return True, ""  # team accounts aren't rate-limited on code requests
    if db.count_usage("code_request", _day_ago(), ip=ip) >= MAX_CODES_PER_IP_PER_DAY:
        return False, "Too many codes requested from this network today. Try again tomorrow."
    if device_id and db.count_usage("code_request", _day_ago(), device=device_id) >= MAX_CODES_PER_DEVICE_PER_DAY:
        return False, "This device has requested too many codes today. Try again tomorrow."
    return True, ""


def issue_code(email: str, ip: str, device: str = "") -> str:
    existing = db.get_verification(email)
    now = datetime.now()
    if existing and existing.get("last_sent_at") and not is_internal(email):
        last = datetime.fromisoformat(existing["last_sent_at"])
        if now - last < RESEND_COOLDOWN:
            raise ValueError("Please wait a few seconds before requesting another code.")
    code = f"{secrets.randbelow(1_000_000):06d}"
    db.upsert_verification(email, code, (now + CODE_TTL).isoformat(), now.isoformat())
    db.record_usage("code_request", email, ip, device)
    return code


def check_code(email: str, code: str) -> tuple[bool, str]:
    v = db.get_verification(email)
    if not v:
        return False, "Request a code first."
    if v["verified"]:
        return True, ""
    if v["attempts"] >= MAX_CODE_ATTEMPTS:
        return False, "Too many wrong attempts. Request a new code."
    if datetime.now() > datetime.fromisoformat(v["expires_at"]):
        return False, "That code expired. Request a new one."
    db.bump_verification_attempts(email)
    if not hmac.compare_digest(str(v["code"]), str(code).strip()):
        return False, "Incorrect code."
    db.mark_verified(email)
    return True, ""


# ── call quota ────────────────────────────────────────────────────────

def reserve_call(email: str, ip: str, device: str = "") -> tuple[bool, str, dict]:
    """Atomically enforce burst + daily caps AND record the call in one locked
    transaction. Returns (ok, message, meta) where meta carries a retryAfter
    hint (seconds) for cooldowns or kind='daily' for a hard cap.

    The DEVICE cap is the anti-farming layer: swapping emails in the same browser
    doesn't reset it, since the fingerprint stays the same."""
    if is_internal(email):
        db.record_usage("call", email, ip, device)  # log it, but no caps for the team
        return True, "", {}
    day = _day_ago()
    # (since, cap, by_email, by_ip, by_device, message, meta)
    limits = [
        (_minutes_ago(1), MAX_CALLS_GLOBAL_PER_MIN, False, False, False,
         "Aria's taking a lot of calls right now — try again in a minute.", {"retryAfter": 60}),
        (_minutes_ago(1), MAX_CALLS_PER_EMAIL_PER_MIN, True, False, False,
         "Just a moment between calls.", {"retryAfter": 60}),
        (_minutes_ago(5), MAX_CALLS_PER_IP_PER_5MIN, False, True, False,
         "You're going a little fast — try again in a few minutes.", {"retryAfter": 300}),
        (day, settings.daily_calls_global, False, False, False,
         "Aria is at today's demo capacity. Please try again tomorrow.", {"kind": "daily"}),
        (day, settings.daily_calls_per_email, True, False, False,
         f"That's your {settings.daily_calls_per_email} calls for today — Aria resets tomorrow.", {"kind": "daily"}),
        (day, settings.daily_calls_per_ip, False, True, False,
         f"This network has used its {settings.daily_calls_per_ip} calls for today.", {"kind": "daily"}),
    ]
    if device:
        limits.append((day, settings.daily_calls_per_device, False, False, True,
                       f"This device has used its {settings.daily_calls_per_device} demo calls for today.", {"kind": "daily"}))
    return db.reserve_call_slot(email, ip, device, limits)


def calls_remaining_today(email: str) -> int:
    if is_internal(email):
        return 999  # effectively unlimited for the team
    used = db.count_usage("call", _day_ago(), email=email)
    return max(0, settings.daily_calls_per_email - used)


def raise_limit(msg: str, meta: dict):
    """429 whose JSON body carries the message + a retryAfter / daily hint the UI
    branches on (cooldown countdown vs hard daily cap)."""
    from fastapi import HTTPException
    detail = {"message": msg, **{k: v for k, v in meta.items() if k in ("retryAfter", "kind")}}
    raise HTTPException(status_code=429, detail=detail)


# ── session tokens (web Talk-to-Aria) ─────────────────────────────────
# token = base64ish "email|exp|sig" — stateless, signed, short-lived.

def mint_session(email: str) -> str:
    exp = int(time.time()) + settings.session_ttl_seconds
    nonce = secrets.token_hex(8)  # per-token salt — no two tokens are ever identical
    payload = f"{email}|{exp}|{nonce}"
    sig = hmac.new(_secret().encode(), payload.encode(), hashlib.sha256).hexdigest()
    return f"{payload}|{sig}"


def verify_session(token: str) -> str | None:
    """Returns the email if the token is valid + unexpired, else None."""
    try:
        email, exp, nonce, sig = token.split("|")
    except (ValueError, AttributeError):
        return None
    expected = hmac.new(_secret().encode(), f"{email}|{exp}|{nonce}".encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    if int(exp) < time.time():
        return None
    return email
