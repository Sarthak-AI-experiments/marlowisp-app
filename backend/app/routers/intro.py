"""Data for the intro story: the scripted demo call (Scene 3), live stats,
and practice-name personalization."""
from fastapi import APIRouter
from pydantic import BaseModel

from app import db
from app.config import settings
from app.routers.admin import AVG_PRODUCTION_PER_APPOINTMENT

router = APIRouter()

# The replay scene always plays this curated script — real transcripts are too
# messy for the brand film (user decision; don't switch back to DB transcripts).
DEMO_REPLAY = {
    "isReal": False,
    "patientName": "Sarah Mitchell",
    "bookedSlot": "Tuesday at 9:00 AM",
    "lines": [
        {"role": "aria", "text": "Hi, may I speak with Sarah? This is Aria, an AI assistant calling on behalf of Bright Smile Dental."},
        {"role": "patient", "text": "Oh, hi, yes, this is Sarah."},
        {"role": "aria", "text": "You're due for your six-month cleaning. I have Tuesday at 9 AM or Thursday at 2 PM. Does either work?"},
        {"role": "patient", "text": "Tuesday at 9 works."},
        {"role": "aria", "text": "Perfect, you're all set for Tuesday at 9:00 AM. You'll get a text confirmation shortly."},
    ],
}

@router.get("/intro-data")
async def intro_data():
    s = db.call_stats()
    return {
        "replay": DEMO_REPLAY,
        "stats": {
            **s,
            "revenueRecovered": s["appointmentsRecovered"] * AVG_PRODUCTION_PER_APPOINTMENT,
        },
        "practiceName": db.get_setting("practice_name") or settings.practice_name,
    }


class PracticeNameRequest(BaseModel):
    practiceName: str


@router.post("/admin/practice-name")
async def set_practice_name(body: PracticeNameRequest):
    name = body.practiceName.strip()[:80]
    if name:
        db.set_setting("practice_name", name)
    return {"success": True, "practiceName": name or db.get_setting("practice_name")}
