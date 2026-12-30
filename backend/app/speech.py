"""Speech provider configuration and server-side Wispr Flow client-token minting.

Verified against api-docs.wisprflow.ai (generate_access_token, client_side_auth_basics, websocket_api):
POST {base}/generate_access_token with `Authorization: Bearer <org key>` and {client_id, duration_secs, metadata}
returns {access_token, expires_in}. The browser then opens {ws_url}?client_key=Bearer%20<JWT>. Audio never
touches this server, and nothing here stores audio.
"""

import httpx
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from .api import exam_or_404, session_or_404
from .config import settings
from .auth import require_student
from .db import get_db
from .security import Lockout

api = APIRouter(prefix="/api")
STUDENT = Depends(require_student)

DISCLOSURE = ("Your voice is turned into text on this device and does not leave it. Only if that cannot run here does "
              "another service hear you: Wispr Flow, if this server has its key, or your browser's speech service "
              "(Google's in Chrome). Assist Zero never records or stores audio; only the text transcript is kept.")

_transport: httpx.BaseTransport | None = None  # tests inject a mock transport
mint_limit = Lockout(max_failures=30, window_s=600)  # at most 30 Wispr tokens per session per 10 minutes


def _check(s) -> None:
    if s.status not in ("frozen", "in_progress"):
        raise HTTPException(409, "Voice input becomes available after the dictionary is frozen." if s.status == "setup"
                            else "This exam has been submitted.")


def approved_terms(s) -> list[str]:
    return [t["term"] for t in (s.dictionary or [])]


@api.get("/sessions/{sid}/speech/config", dependencies=[STUDENT])
def speech_config(sid: str, db: Session = Depends(get_db)):
    s = session_or_404(db, sid)
    wispr = settings.wispr_api_key and not exam_or_404(s.exam_id)["language_paper"]
    return {"wispr": "CONFIGURED" if wispr else "NOT_CONFIGURED",
            "terms": approved_terms(s), "web_speech_lang": "en-IN", "disclosure": DISCLOSURE}


@api.post("/sessions/{sid}/speech/token", dependencies=[STUDENT])
def mint_token(sid: str, db: Session = Depends(get_db)):
    s = session_or_404(db, sid)
    _check(s)
    if exam_or_404(s.exam_id)["language_paper"]:
        raise HTTPException(409, "Wispr Flow is off in language papers: it rewrites what was said.")
    if mint_limit.locked_for(sid):
        raise HTTPException(429, "Too many voice connection requests. Please wait a moment.")
    if not settings.wispr_api_key:
        raise HTTPException(503, "Wispr Flow is not configured on this server (WISPR_API_KEY missing).")
    try:
        with httpx.Client(timeout=8, transport=_transport) as c:
            r = c.post(f"{settings.wispr_api_base}/generate_access_token",
                       headers={"Authorization": f"Bearer {settings.wispr_api_key}"},
                       json={"client_id": s.id, "duration_secs": settings.wispr_token_ttl_s,
                             "metadata": {"app": "assist-zero"}})
    except httpx.HTTPError as e:
        raise HTTPException(502, "Wispr Flow is unreachable. Switching to the browser speech fallback.") from e
    if r.status_code == 401:
        raise HTTPException(502, "Wispr Flow rejected the server's API key.")
    if r.status_code != 200 or "access_token" not in r.json():
        raise HTTPException(502, f"Wispr Flow token request failed (HTTP {r.status_code}).")
    mint_limit.fail(sid)  # counts successful mints
    body = r.json()
    return {"access_token": body["access_token"], "expires_in": body.get("expires_in", settings.wispr_token_ttl_s),
            "websocket_url": settings.wispr_ws_url, "language": ["en"],
            # Only the invigilator-frozen dictionary is injected as recognition context.
            "dictionary_context": approved_terms(s)}
