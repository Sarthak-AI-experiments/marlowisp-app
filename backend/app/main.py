import socketio
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.base import BaseHTTPMiddleware

from app.config import settings
from app.routers import admin, auth, book, calls, intro, slots, webhook
from app.sockets import sio

# hide framework version + docs in production (less for an attacker to fingerprint)
_prod = settings.app_env == "production"
api = FastAPI(
    title="Acme Voice · Dental Middleware",
    version="1.0.0",
    docs_url=None if _prod else "/docs",
    redoc_url=None,
    openapi_url=None if _prod else "/openapi.json",
)

# same-origin in production (served behind nginx); permissive only for local dev
api.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins if _prod else ["*"],
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type"],
)


class StripServerHeaders(BaseHTTPMiddleware):
    """Remove headers that reveal the stack/host so the origin is harder to fingerprint."""
    async def dispatch(self, request, call_next):
        resp = await call_next(request)
        for h in ("server", "x-powered-by"):
            if h in resp.headers:
                del resp.headers[h]
        return resp


api.add_middleware(StripServerHeaders)

api.include_router(slots.router)
api.include_router(book.router)
api.include_router(webhook.router)
api.include_router(admin.router)
api.include_router(calls.router)
api.include_router(intro.router)
api.include_router(auth.router)

# Socket.IO wraps the FastAPI app; uvicorn serves `app.main:app`
app = socketio.ASGIApp(sio, other_asgi_app=api)
