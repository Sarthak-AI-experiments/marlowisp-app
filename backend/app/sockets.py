import socketio

sio = socketio.AsyncServer(async_mode="asgi", cors_allowed_origins="*")


async def emit_call_update(payload: dict):
    """Active-call status changes (ringing / in-progress / ended)."""
    await sio.emit("call_update", payload)


async def emit_appointment_booked(payload: dict):
    await sio.emit("appointment_booked", payload)


async def emit_call_logged(payload: dict):
    await sio.emit("call_logged", payload)


async def emit_transcript_line(payload: dict):
    """One line of live conversation: { role: 'aria'|'patient'|'system', text }."""
    await sio.emit("transcript_line", payload)
