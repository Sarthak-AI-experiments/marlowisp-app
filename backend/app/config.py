from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # Vapi
    vapi_api_key: str = ""          # private key — server only; also signs web JWTs
    vapi_public_key: str = ""       # legacy; no longer shipped to browsers
    vapi_org_id: str = ""            # your Vapi org — set via VAPI_ORG_ID
    vapi_phone_number_id: str = ""   # outbound caller id — set via VAPI_PHONE_NUMBER_ID
    vapi_assistant_id: str = ""

    # ── Email (AWS SES) + abuse limits ───────────────────────────────
    ses_region: str = "us-east-1"
    ses_from: str = "Aria <aria@example.com>"
    ses_access_key_id: str = ""
    ses_secret_access_key: str = ""
    # where contact-form leads are emailed (comma-separated)
    contact_inbox: str = "bd@example.com"
    # per-identity daily caps for the paid call paths
    daily_calls_per_email: int = 5
    daily_calls_per_ip: int = 5
    daily_calls_per_device: int = 5  # anti-farming: survives email swaps in one browser
    daily_calls_global: int = 100   # hard ceiling across everyone (botnet backstop)
    session_ttl_seconds: int = 600  # web-call token lifetime
    # "production" locks CORS to the public origin + hides docs/headers; "dev" stays permissive
    app_env: str = "dev"

    # NexHealth
    nexhealth_api_key: str = ""
    nexhealth_subdomain: str = ""
    nexhealth_location_id: str = ""
    nexhealth_provider_id: str = ""
    nexhealth_appointment_type_id: str = ""

    # App
    port: int = 3000
    # "local" = built-in SQLite scheduling engine; "nexhealth" = real PMS sync
    scheduling_provider: str = "local"
    public_base_url: str = "http://localhost:3000"
    # all hostnames the demo is served on — CORS + the origin-locked Vapi JWT
    # accept any of these. Comma-separated; override via env in production.
    allowed_origins_csv: str = (
        "https://aria.example.com"
    )
    practice_name: str = "Bright Smile Dental"

    @property
    def allowed_origins(self) -> list[str]:
        return [o.strip() for o in self.allowed_origins_csv.split(",") if o.strip()]


settings = Settings()
