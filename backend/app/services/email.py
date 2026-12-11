"""Transactional email via AWS SES (production access in us-east-1).

Sends the Talk-to-Aria verification code. Uses a dedicated SES-send-only IAM
user (creds in env) so the box never holds broad AWS access.
"""
import boto3
from botocore.exceptions import BotoCoreError, ClientError

from app.config import settings


class EmailError(Exception):
    pass


def _client():
    return boto3.client(
        "ses",
        region_name=settings.ses_region,
        aws_access_key_id=settings.ses_access_key_id or None,
        aws_secret_access_key=settings.ses_secret_access_key or None,
    )


def send_verification_code(to_email: str, code: str, practice: str | None = None):
    who = f" for {practice}" if practice else ""
    subject = f"Your Aria verification code: {code}"
    text = (
        f"Your verification code{who} is {code}.\n\n"
        "Enter it to start your live conversation with Aria. "
        "It expires in 10 minutes.\n\nAcme Voice"
    )
    html = f"""\
<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:440px;margin:auto;color:#1D1D1F">
  <p style="font-size:15px;color:#6E6E73">Your verification code{who}</p>
  <div style="font-size:38px;font-weight:700;letter-spacing:8px;
              background:linear-gradient(120deg,#3B82F6,#4F46E5,#7D5FFF);
              -webkit-background-clip:text;background-clip:text;color:transparent">{code}</div>
  <p style="font-size:14px;color:#6E6E73;margin-top:18px">
    Enter it to start your live conversation with Aria. Expires in 10 minutes.</p>
  <p style="font-size:12px;color:#AEAEB2;margin-top:24px">Acme Voice · dental voice agent</p>
</div>"""
    try:
        _client().send_email(
            Source=settings.ses_from,
            Destination={"ToAddresses": [to_email]},
            Message={
                "Subject": {"Data": subject},
                "Body": {"Text": {"Data": text}, "Html": {"Data": html}},
            },
        )
    except (BotoCoreError, ClientError) as e:
        raise EmailError(str(e))


def send_lead_notification(lead: dict):
    """Email the BD inbox the moment a prospect enters their email for a code —
    practice name + email. Best-effort: a failure here must never block the
    verification code from going out."""
    body = (
        "New Talk-to-Aria demo lead:\n\n"
        f"Practice: {lead.get('practice_name') or '—'}\n"
        f"Email:    {lead.get('email')}\n"
        f"When:     {lead.get('created_at')}\n"
    )
    try:
        _client().send_email(
            Source=settings.ses_from,
            Destination={"ToAddresses": [a.strip() for a in settings.contact_inbox.split(",") if a.strip()]},
            ReplyToAddresses=[lead["email"]] if lead.get("email") else [],
            Message={
                "Subject": {"Data": f"New Aria lead: {lead.get('practice_name') or 'Unknown practice'}"},
                "Body": {"Text": {"Data": body}},
            },
        )
    except (BotoCoreError, ClientError):
        pass  # never block the code send


def send_contact_notification(lead: dict):
    """Email the team when someone submits the contact form. Best-effort —
    the lead is already saved to the DB, so failures here aren't fatal."""
    to = settings.contact_inbox
    if not to:
        return
    body = (
        f"New contact from the Aria demo:\n\n"
        f"Name:    {lead.get('name')}\n"
        f"Email:   {lead.get('email')}\n"
        f"Company: {lead.get('company') or '—'}\n\n"
        f"Message:\n{lead.get('message') or '—'}\n"
    )
    try:
        _client().send_email(
            Source=settings.ses_from,
            Destination={"ToAddresses": [a.strip() for a in to.split(",") if a.strip()]},
            ReplyToAddresses=[lead["email"]] if lead.get("email") else [],
            Message={
                "Subject": {"Data": f"New Aria lead: {lead.get('name')} ({lead.get('company') or 'no company'})"},
                "Body": {"Text": {"Data": body}},
            },
        )
    except (BotoCoreError, ClientError):
        pass  # saved in DB regardless
