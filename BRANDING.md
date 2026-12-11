# Branding

White-label build of the dental voice agent ("Aria"). Placeholder branding:

| Placeholder | Meaning |
|---|---|
| `Acme Voice` | Product name: page title, logo alt text, emails, API title |
| `Acme` | Company name in the intro story ("Acme builds custom AI voice agents") |
| `example.com` | Sender address, lead inbox, internal domain, allowed origins, deploy health check |

`Aria` (the agent persona) and `Bright Smile Dental` (the demo practice) are product content,
not company branding. Rename them separately if the client wants to.

## Rebrand for a client

```bash
python3 scripts/rebrand.py --product "Nimbus HR" --company "Nimbus Technologies" \
  --short Nimbus --slug nimbus --domain nimbus.io --dry-run
```

This turns `Acme Voice` into `<short> Voice` (e.g. "Nimbus Voice"). Edit those strings by hand
if the client wants a different product name.

## What the script does not cover

1. **Logo**: `frontend/public/logo.png` is a placeholder wordmark (about 3.8:1, transparent).
2. **Narration audio**: `frontend/public/voice/scene1.mp3` and `scene7.mp3` go with the
   captions that named the company. They probably say the old company name out loud.
   Regenerate them with the same TTS voice:
   - scene 1: "Hey there, meet Aria, Acme's adaptive voice agent for dental practices"
   - scene 7: "This is Aria. Yours could be next. Acme builds custom AI voice agents for dental, and beyond."
   Listen to the other scene clips before launch as well.
3. **Accounts**: `VAPI_API_KEY`, `VAPI_ORG_ID`, `VAPI_PHONE_NUMBER_ID`, `VAPI_ASSISTANT_ID`, the SES
   credentials and the NexHealth values all belong to the client. See `backend/.env.example`.
   Then run `backend/scripts/setup_vapi.py`.
4. **Deploy**: `.github/workflows/deploy.yml` deploys over SSH to `DEPLOY_HOST` and health-checks
   `aria.example.com`.
