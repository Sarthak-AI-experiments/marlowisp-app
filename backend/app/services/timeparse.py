"""Resolve a patient's spoken timing ("next week", "Friday afternoon") into a
real search window. The LLM never computes dates — it relays the patient's
words and the backend owns the calendar.
"""
import re
from datetime import date, timedelta

WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
MONTHS = {
    "january": 1, "february": 2, "march": 3, "april": 4, "may": 5, "june": 6,
    "july": 7, "august": 8, "september": 9, "october": 10, "november": 11, "december": 12,
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "jun": 6, "jul": 7, "aug": 8,
    "sep": 9, "sept": 9, "oct": 10, "nov": 11, "dec": 12,
}

# spoken ordinals — STT writes "June twentieth", not "June 20th"
ORDINAL_WORDS = {
    "first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5, "sixth": 6,
    "seventh": 7, "eighth": 8, "ninth": 9, "tenth": 10, "eleventh": 11, "twelfth": 12,
    "thirteenth": 13, "fourteenth": 14, "fifteenth": 15, "sixteenth": 16,
    "seventeenth": 17, "eighteenth": 18, "nineteenth": 19, "twentieth": 20,
    "twenty-first": 21, "twenty first": 21, "twenty-second": 22, "twenty second": 22,
    "twenty-third": 23, "twenty third": 23, "twenty-fourth": 24, "twenty fourth": 24,
    "twenty-fifth": 25, "twenty fifth": 25, "twenty-sixth": 26, "twenty sixth": 26,
    "twenty-seventh": 27, "twenty seventh": 27, "twenty-eighth": 28, "twenty eighth": 28,
    "twenty-ninth": 29, "twenty ninth": 29, "thirtieth": 30, "thirty-first": 31, "thirty first": 31,
}


_UNIT_ORDINAL = {
    "first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5,
    "sixth": 6, "seventh": 7, "eighth": 8, "ninth": 9,
}


def _word_to_day(text: str) -> str:
    """Rewrite spoken ordinals to digits so the date regexes catch them:
    'June twentieth' -> 'June 20'. Longest phrases first (twenty-second before second)."""
    # Deepgram with smartFormat off renders a spoken "twenty-second" as
    # "20 second" / "twenty second" / "22 second" — stitch the tens word and the
    # unit ordinal back into one number BEFORE the unit ("second") gets rewritten
    # to "2" on its own. This is the bug that turned "the 22nd" into "the 20th".
    def _combine(m):
        tens = 20 if m.group(1) in ("twenty", "20") else 30
        return str(tens + _UNIT_ORDINAL[m.group(2)])
    text = re.sub(
        r"\b(twenty|thirty|20|30)[\s-]+(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)\b",
        _combine, text)
    for word, num in sorted(ORDINAL_WORDS.items(), key=lambda kv: -len(kv[0])):
        text = re.sub(rf"\b{re.escape(word)}\b", str(num), text)
    return text


def slot_label_key(label: str) -> tuple | None:
    """Reduce a slot phrasing to a comparable (month, day, hour, minute) tuple so
    Aria's spoken form ("Wednesday, June seventeenth at 11 AM") matches the
    canonical slot string ("Wednesday June 17 at 11:00 AM"). Returns None if a
    month, day, and time can't all be recovered."""
    t = _word_to_day((label or "").lower())
    # pull (and remove) the time first so its digits don't get read as the day
    tm = re.search(r"\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\.?", t)
    if not tm:
        return None
    hour = int(tm.group(1)) % 12 + (12 if tm.group(3) == "p" else 0)
    minute = int(tm.group(2) or 0)
    t = t[:tm.start()] + " " + t[tm.end():]
    mnum = next((mn for mname, mn in MONTHS.items() if re.search(rf"\b{mname}\b", t)), None)
    dm = re.search(r"\b(\d{1,2})(?:st|nd|rd|th)?\b", t)
    if mnum is None or not dm:
        return None
    return (mnum, int(dm.group(1)), hour, minute)


def _explicit_date(text: str, today: date) -> date | None:
    """Pull an explicit calendar date out of the phrasing: 'June 22', 'the 22nd',
    '22nd of June', 'on the 20th', 'June twentieth'. Day-only defaults to the
    current (or next) month so it never resolves to a past date."""
    text = _word_to_day(text)
    # "June 22" / "22nd of June" / "June 22nd"
    for mname, mnum in MONTHS.items():
        m = re.search(rf"{mname}\.?\s+(\d{{1,2}})", text) or re.search(rf"(\d{{1,2}})(?:st|nd|rd|th)?\s+(?:of\s+)?{mname}", text)
        if m:
            day = int(m.group(1))
            year = today.year + 1 if (mnum, day) < (today.month, today.day) else today.year
            try:
                return date(year, mnum, day)
            except ValueError:
                return None
    # bare day-of-month: "the 22nd", "on the 20th", or a spoken ordinal already
    # converted to a digit ("the 17") — assume this month, roll to next if past
    m = re.search(r"\b(?:the\s+|on\s+the\s+)?(\d{1,2})(?:st|nd|rd|th)\b", text) \
        or re.search(r"\b(?:on\s+)?the\s+(\d{1,2})\b", text)
    if m:
        day = int(m.group(1))
        for base in (today, (today.replace(day=1) + timedelta(days=32)).replace(day=1)):
            try:
                cand = base.replace(day=day)
                if cand >= today:
                    return cand
            except ValueError:
                continue
    return None


def parse_when(when: str | None, today: date) -> tuple[str, int, str | None]:
    """Returns (start_date_iso, days_window, time_of_day | None)."""
    text = (when or "").lower()

    time_of_day = None
    if "morning" in text:
        time_of_day = "morning"
    elif "afternoon" in text:
        time_of_day = "afternoon"
    elif "evening" in text or "night" in text:
        time_of_day = "evening"

    next_monday = today + timedelta(days=7 - today.weekday())

    # an explicit date the patient named ("June 22nd", "the 20th") wins over
    # everything — this was the gap that made Aria say "no openings on the 22nd"
    # when the 22nd was wide open. "after/from <date>" widens the window forward.
    explicit = _explicit_date(text, today)
    if explicit:
        widen = bool(re.search(r"\bafter\b|\bfrom\b|\bonwards?\b|\bor later\b", text))
        return explicit.isoformat(), (30 if widen else 1), time_of_day

    if "tomorrow" in text:
        return (today + timedelta(days=1)).isoformat(), 1, time_of_day
    if "today" in text:
        return today.isoformat(), 1, time_of_day
    if "week after" in text or "two week" in text or "2 week" in text:
        return (next_monday + timedelta(days=7)).isoformat(), 7, time_of_day
    if "next week" in text:
        return next_monday.isoformat(), 7, time_of_day
    if "this week" in text:
        return today.isoformat(), max(1, 7 - today.weekday()), time_of_day
    if "next month" in text:
        first_next = (today.replace(day=1) + timedelta(days=32)).replace(day=1)
        return first_next.isoformat(), 30, time_of_day
    for i, name in enumerate(WEEKDAYS):
        if name in text:
            ahead = (i - today.weekday()) % 7
            if ahead == 0:  # "Friday" said on a Friday means next Friday
                ahead = 7
            return (today + timedelta(days=ahead)).isoformat(), 1, time_of_day

    return today.isoformat(), 7, time_of_day


def is_pagination_request(when: str | None, has_after: bool, today: date) -> bool:
    """True when the patient wants times LATER than the ones already offered
    ("anything after that?", "later?", "what else?") rather than naming a fresh
    window. A concrete window or explicit date is NOT pagination — parse_when
    owns those. This is what lets Aria walk forward through the calendar instead
    of re-reading the same earliest slots."""
    if has_after:
        return True
    w = (when or "").lower()
    if not re.search(r"\b(later|after|else|other|another|more)\b", w):
        return False
    if re.search(r"\b(week|month|tomorrow|today|mon|tue|wed|thu|fri|sat|sun)", w):
        return False
    return _explicit_date(w, today) is None


def filter_time_of_day(slots: list[dict], time_of_day: str | None) -> list[dict]:
    if not time_of_day:
        return slots
    def hour(s):
        return int(s["startTime"][11:13])
    if time_of_day == "morning":
        return [s for s in slots if hour(s) < 12]
    if time_of_day == "afternoon":
        return [s for s in slots if 12 <= hour(s) < 17]
    return [s for s in slots if hour(s) >= 17]
