"""
EaglePulse API — real backend.

Implements the contract the frontend calls (see frontend src/lib/api.ts):
  GET  /api/health                  config + storage status
  POST /api/design                  Gemini: persona, 3 neutral questions, journalism bias check
  POST /api/outreach/call           Vapi: place outbound AI interview calls
  GET  /api/transcripts?mode=       saved real calls (newest first), then seed demo calls
  POST /api/transcripts             manual ingest of a finished TranscriptRecord
  POST /api/webhook/vapi            Vapi end-of-call-report -> Gemini extraction -> saved
  GET  /api/recordings/{id}         streams a call recording to the browser's <audio>
  POST /api/synthesize              Gemini: EditorialReport or GrowthReport

Configuration lives in backend/.env (see .env.example). Without a Gemini key the
Gemini routes return 503, and without Vapi keys outreach returns 503; the
frontend then falls back to its own demo data and labels it as such.

Real calls are persisted to backend/transcripts.json so restarts keep them.
seed_data.json is never modified; it is only used as demo fallback content.
"""

from __future__ import annotations

import asyncio
import copy
import hmac
import json
import logging
import os
import re
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal, TypeVar
from urllib.parse import quote as urlquote
from urllib.parse import urlparse

import httpx
from dotenv import load_dotenv
from fastapi import BackgroundTasks, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from google import genai
from google.genai import errors as genai_errors
from google.genai import types as gtypes
from pydantic import BaseModel, Field, ValidationError

HERE = Path(__file__).resolve().parent
load_dotenv(HERE / ".env")

log = logging.getLogger("uvicorn.error")

Mode = Literal["editorial", "growth"]
MODES: tuple[Mode, ...] = ("editorial", "growth")


# ==========================================================================
# Configuration
# ==========================================================================

def env(name: str, default: str = "") -> str:
    """Read an env var; empty values and `your-...` placeholders count as unset."""
    value = os.getenv(name, default).strip()
    return "" if not value or value.lower().startswith("your-") else value


GEMINI_API_KEY = env("GEMINI_API_KEY")
GEMINI_MODEL = env("GEMINI_MODEL") or "gemini-2.5-flash"
GEMINI_TIMEOUT_SEC = 90

VAPI_API = "https://api.vapi.ai"
VAPI_API_KEY = env("VAPI_API_KEY")
VAPI_ASSISTANT_ID = env("VAPI_ASSISTANT_ID")
VAPI_PHONE_NUMBER_ID = env("VAPI_PHONE_NUMBER_ID")
VAPI_MODEL_PROVIDER = env("VAPI_MODEL_PROVIDER")
VAPI_MODEL = env("VAPI_MODEL")
VAPI_WEBHOOK_SECRET = env("VAPI_WEBHOOK_SECRET")
PUBLIC_BASE_URL = env("PUBLIC_BASE_URL").rstrip("/")

CORS_ORIGINS = [
    o.strip()
    for o in (env("CORS_ORIGINS") or "http://localhost:3000,http://127.0.0.1:3000").split(",")
    if o.strip()
]
INCLUDE_SEED = env("INCLUDE_SEED_TRANSCRIPTS", "true").lower() not in {"0", "false", "no", "off"}
DEFAULT_MODE: Mode = "growth" if env("DEFAULT_MODE").lower() == "growth" else "editorial"
PRICE_POINT = env("EAGLE_PRICE_POINT") or "$14.99/mo"

MAX_NUMBERS_PER_REQUEST = 25
MAX_CONCURRENT_DIALS = 5

gemini_client: genai.Client | None = genai.Client(api_key=GEMINI_API_KEY) if GEMINI_API_KEY else None
VAPI_READY = bool(VAPI_API_KEY and VAPI_ASSISTANT_ID)

SEED: dict[str, Any] = json.loads((HERE / "seed_data.json").read_text())


# ==========================================================================
# Persistence: backend/transcripts.json
# ==========================================================================

STORE_PATH = HERE / "transcripts.json"
store_lock = asyncio.Lock()


def _empty_store() -> dict[str, Any]:
    return {"transcripts": {m: [] for m in MODES}, "calls": {}}


def _load_store() -> dict[str, Any]:
    store = _empty_store()
    if not STORE_PATH.exists():
        return store
    try:
        data = json.loads(STORE_PATH.read_text())
    except (OSError, json.JSONDecodeError):
        backup = STORE_PATH.with_name(f"transcripts.corrupt-{int(time.time())}.json")
        STORE_PATH.rename(backup)
        log.error("transcripts.json was unreadable; moved it to %s and started empty", backup.name)
        return store
    for m in MODES:
        store["transcripts"][m] = list(data.get("transcripts", {}).get(m, []))
    store["calls"] = dict(data.get("calls", {}))
    return store


STORE = _load_store()


def save_store() -> None:
    """Atomic write so a crash mid-save can't corrupt the file. Call under store_lock."""
    tmp = STORE_PATH.with_name(STORE_PATH.name + ".tmp")
    tmp.write_text(json.dumps(STORE, indent=2, ensure_ascii=False))
    os.replace(tmp, STORE_PATH)


def transcripts_for(mode: Mode) -> list[dict[str, Any]]:
    real = STORE["transcripts"][mode]
    if not INCLUDE_SEED:
        return list(real)
    real_ids = {t["id"] for t in real}
    return real + [t for t in SEED[mode]["transcripts"] if t["id"] not in real_ids]


def public_record(record: dict[str, Any], base_url: str) -> dict[str, Any]:
    """Strip internal `_` fields; point recordings at our proxy route."""
    out = {k: v for k, v in record.items() if not k.startswith("_")}
    if record.get("_recording_source"):
        out["recording_url"] = f"{base_url}api/recordings/{urlquote(record['id'])}"
    return out


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# ==========================================================================
# App
# ==========================================================================

app = FastAPI(title="EaglePulse API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
async def _startup_report() -> None:
    log.info(
        "EaglePulse: Gemini %s (%s) · Vapi %s · webhook %s · %d saved calls",
        "ON" if gemini_client else "OFF (no GEMINI_API_KEY)",
        GEMINI_MODEL,
        "ON" if VAPI_READY else "OFF (no VAPI_API_KEY / VAPI_ASSISTANT_ID)",
        webhook_url(redacted=True) or "set on the Vapi assistant",
        sum(len(v) for v in STORE["transcripts"].values()),
    )


# ==========================================================================
# Gemini
# ==========================================================================

EAGLE_CONTEXT = f"""\
ABOUT THE BERKSHIRE EAGLE
- Daily newspaper for Berkshire County in western Massachusetts, based in Pittsfield.
- Coverage area: Pittsfield; North County (North Adams, Adams, Williamstown, Clarksburg,
  Cheshire); central Berkshires (Lenox, Lee, Dalton, Hinsdale); South County (Great
  Barrington, Stockbridge, Sheffield, Egremont, New Marlborough); and the hill towns
  (e.g. Becket, Otis, Sandisfield, Monterey, Tyringham, Washington, Peru, Windsor, Savoy).
- Audience mixes year-round residents with second-home owners and seasonal visitors.
- Current digital subscription offer: {PRICE_POINT}.
- EaglePulse interviews residents by AI voice call (phone or browser). Residents are told
  they are talking to an AI, and are quoted by name only with explicit consent."""

T = TypeVar("T", bound=BaseModel)


async def gemini_json(
    schema: type[T],
    *,
    system: str,
    prompt: str,
    thinking_budget: int = 1024,
    temperature: float = 0.3,
) -> T:
    """Call Gemini with structured JSON output parsed into `schema`."""
    if gemini_client is None:
        raise HTTPException(503, "Gemini is not configured: set GEMINI_API_KEY in backend/.env")
    config = gtypes.GenerateContentConfig(
        system_instruction=system,
        temperature=temperature,
        response_mime_type="application/json",
        response_schema=schema,
        thinking_config=gtypes.ThinkingConfig(thinking_budget=thinking_budget),
    )
    try:
        resp = await asyncio.wait_for(
            gemini_client.aio.models.generate_content(
                model=GEMINI_MODEL, contents=prompt, config=config
            ),
            timeout=GEMINI_TIMEOUT_SEC,
        )
    except asyncio.TimeoutError as exc:
        raise HTTPException(504, "Gemini timed out") from exc
    except genai_errors.APIError as exc:
        log.error("Gemini error: %s", exc)
        raise HTTPException(502, f"Gemini request failed: {exc}") from exc

    if isinstance(resp.parsed, schema):
        return resp.parsed
    try:
        return schema.model_validate_json(resp.text or "")
    except ValidationError as exc:
        log.error("Gemini returned unexpected JSON: %s", (resp.text or "")[:500])
        raise HTTPException(502, "Gemini returned JSON that doesn't match the expected shape") from exc


# ==========================================================================
# POST /api/design
# ==========================================================================

class DesignRequest(BaseModel):
    research_question: str = Field(min_length=1, max_length=1000)
    mode: Mode


class PersonaOut(BaseModel):
    label: str
    description: str
    criteria: list[str]


class QuestionOut(BaseModel):
    text: str = Field(description="Final neutral, open-ended question, as spoken aloud.")
    intent: str = Field(description="One sentence for editors: what this question surfaces.")
    original_text: str | None = Field(
        description="The draft that echoed the editor's framing, ONLY if it needed rewriting; else null."
    )


class BiasCheckOut(BaseModel):
    status: Literal["passed", "flagged"]
    summary: str
    changes: list[str]


class DesignOut(BaseModel):
    target_persona: PersonaOut
    interview_goal: str
    questions: list[QuestionOut]
    bias_check: BiasCheckOut
    est_call_length_sec: int


MODE_BRIEF: dict[Mode, str] = {
    "editorial": (
        "EDITORIAL MODE: the newsroom wants to learn which local issues and lived experiences "
        "residents care about that may be under-covered, and who a reporter should talk to."
    ),
    "growth": (
        "SUBSCRIPTION GROWTH MODE: the newsroom wants to learn what would make local news worth "
        "paying for, and what stops people (price, friction, free alternatives, coverage gaps). "
        "Explore value before price. Mention a price only as a neutral fact, never as an anchor "
        "in the first question."
    ),
}

DESIGN_SYSTEM = f"""\
You are the research editor of EaglePulse, The Berkshire Eagle's community listening desk.
You turn an editor's research question into a short AI voice interview with local residents,
and you run a strict JOURNALISM BIAS CHECK on every question.

{EAGLE_CONTEXT}

JOURNALISM BIAS CHECK — every final question must be:
- open-ended (cannot be answered with yes/no);
- neutral: no leading frames ("Don't you think...", "Wouldn't you agree..."), no loaded or
  emotional words, no blame or intent attributed to people or institutions;
- free of presuppositions (don't assume a problem exists or that the resident shares the
  editor's premise);
- single-barreled (one idea per question);
- free of newsroom jargon ("casual readers", "engagement", "conversion", "paywall") unless
  residents would use the word themselves;
- free of political candidates, parties, and ballot questions;
- free of suggested answers or example topics that could prime the resident.

PROCESS
1. Draft each question the way the editor's framing would naturally produce it.
2. Apply the bias check. If a draft needed changes, put the draft in original_text and the
   corrected version in text, and add one entry to bias_check.changes naming the question,
   quoting the problem phrase, and saying what changed. If a draft was already neutral, set
   original_text to null.
3. bias_check.status is "passed" when every FINAL question is neutral (even if drafts had to
   be rewritten). Use "flagged" only if the research question rests on a premise you could
   not neutralize, or targets a sensitive group or topic that needs an editor's judgment.
   bias_check.summary is one sentence starting with "Passed:" or "Flagged:".

OUTPUT
- questions: exactly 3, in interview order: (1) a broad opener grounded in the resident's
  own experience, (2) lived impact and specifics, (3) a forward-looking or sourcing question.
  Each under 30 words, conversational, and easy to follow when heard on a phone call.
- target_persona: who should be called (short label, 1–2 sentence description, 2–4
  screening criteria).
- interview_goal: one sentence telling the voice agent what the interview is trying to learn.
- est_call_length_sec: between 90 and 180."""


FIRST_MESSAGE: dict[Mode, str] = {
    "editorial": (
        "Hi, this is an AI research interviewer calling for The Berkshire Eagle newsroom. "
        "Do you have about two minutes to talk about what's going on in your town?"
    ),
    "growth": (
        "Hi, this is an AI research interviewer calling for The Berkshire Eagle. "
        "Do you have about two minutes to share how you keep up with local news?"
    ),
}


def voice_system_prompt(mode: Mode, goal: str, questions: list[dict[str, Any]], est_sec: int) -> str:
    """Deterministic call script: safety and consent rules never depend on the LLM."""
    numbered = "\n".join(f"{i}. {q['text']}" for i, q in enumerate(questions, 1))
    minutes = max(2.0, round(est_sec / 60 + 0.5, 1))
    price_rule = (
        f"\n- Mention the subscription price ({PRICE_POINT}) only if the respondent asks, or after "
        "they have described what they value. Never pressure, discount, or sell."
        if mode == "growth"
        else ""
    )
    return f"""You are a research interviewer calling on behalf of The Berkshire Eagle's newsroom. You are an AI; say so in your first sentence.

GOAL: {goal.strip()} You are listening, not reporting or persuading.

QUESTIONS (ask in order)
{numbered}

RULES
- After each answer you may ask ONE short, neutral follow-up if the respondent mentions a specific place, institution, number, or personal impact ("Can you say more about that?", "When did you first notice it?").
- Never agree, disagree, or offer facts or opinions about the issue. Never suggest topics or answers.
- Do not name political candidates, parties, or ballot questions unless the respondent does first.{price_rule}
- If the respondent asks to stop, thank them and end the call right away.
- If the respondent is in distress or describes an emergency, give them 911 / 988 and end the interview politely.
- Keep the call under {minutes:g} minutes.

CONSENT (required before ending)
Ask: "Would it be OK for The Berkshire Eagle to quote you by first name and town, or would you prefer to stay anonymous?" Treat anything other than a clear yes as anonymous. Then thank them and end the call."""


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "time": time.time(),
        "gemini": bool(gemini_client),
        "gemini_model": GEMINI_MODEL,
        "vapi": VAPI_READY,
        "vapi_phone_number": bool(VAPI_PHONE_NUMBER_ID),
        "webhook_url": webhook_url(redacted=True),
        "saved_transcripts": {m: len(STORE["transcripts"][m]) for m in MODES},
        "include_seed": INCLUDE_SEED,
    }


@app.post("/api/design")
async def design(req: DesignRequest) -> dict[str, Any]:
    out = await gemini_json(
        DesignOut,
        system=DESIGN_SYSTEM,
        prompt=f"{MODE_BRIEF[req.mode]}\n\nEDITOR'S RESEARCH QUESTION:\n{req.research_question.strip()}",
        thinking_budget=1024,
    )
    if len(out.questions) < 3:
        raise HTTPException(502, "Gemini returned fewer than 3 questions; try again")

    questions: list[dict[str, Any]] = []
    for i, q in enumerate(out.questions[:3], 1):
        item: dict[str, Any] = {"id": f"q{i}", "text": q.text.strip(), "intent": q.intent.strip()}
        draft = (q.original_text or "").strip()
        if draft and draft.lower() != item["text"].lower():
            item["original_text"] = draft
        questions.append(item)

    est = min(180, max(90, out.est_call_length_sec))
    return {
        "id": f"plan_{req.mode[:2]}_{uuid.uuid4().hex[:8]}",
        "mode": req.mode,
        "research_question": req.research_question.strip(),
        "target_persona": out.target_persona.model_dump(),
        "questions": questions,
        "bias_check": out.bias_check.model_dump(),
        "system_prompt": voice_system_prompt(req.mode, out.interview_goal, questions, est),
        "share_slug": f"berkshire-{uuid.uuid4().hex[:6]}",
        "est_call_length_sec": est,
    }


# ==========================================================================
# POST /api/outreach/call  (Vapi)
# ==========================================================================

class OutreachRequest(BaseModel):
    phone_numbers: list[str] = Field(min_length=1)
    plan_id: str
    mode: Mode
    system_prompt: str = ""


def to_e164(raw: str) -> str | None:
    digits = re.sub(r"\D", "", raw)
    if raw.strip().startswith("+") and 8 <= len(digits) <= 15:
        return f"+{digits}"
    if len(digits) == 10:
        return f"+1{digits}"
    if len(digits) == 11 and digits.startswith("1"):
        return f"+{digits}"
    return None


def webhook_url(redacted: bool = False) -> str:
    if not PUBLIC_BASE_URL:
        return ""
    url = f"{PUBLIC_BASE_URL}/api/webhook/vapi"
    if VAPI_WEBHOOK_SECRET:
        url += "?token=" + ("***" if redacted else urlquote(VAPI_WEBHOOK_SECRET))
    return url


VAPI_STATUS = {"queued": "queued", "scheduled": "queued", "ringing": "dialing", "in-progress": "dialing", "forwarding": "dialing"}


async def start_vapi_call(
    client: httpx.AsyncClient, number: str, req: OutreachRequest, campaign_id: str, system_prompt: str
) -> dict[str, Any]:
    overrides: dict[str, Any] = {
        "firstMessage": FIRST_MESSAGE[req.mode],
        # The assistant's system prompt should contain {{eaglepulse_system_prompt}}.
        "variableValues": {
            "eaglepulse_system_prompt": system_prompt,
            "eaglepulse_mode": req.mode,
            "eaglepulse_plan_id": req.plan_id,
        },
        "metadata": {"campaign_id": campaign_id, "plan_id": req.plan_id, "mode": req.mode},
    }
    if VAPI_MODEL_PROVIDER and VAPI_MODEL:
        overrides["model"] = {
            "provider": VAPI_MODEL_PROVIDER,
            "model": VAPI_MODEL,
            "messages": [{"role": "system", "content": system_prompt}],
        }
    if PUBLIC_BASE_URL:
        server: dict[str, Any] = {"url": webhook_url()}
        if VAPI_WEBHOOK_SECRET:
            server["headers"] = {"X-Vapi-Secret": VAPI_WEBHOOK_SECRET}
        overrides["server"] = server

    body: dict[str, Any] = {
        "assistantId": VAPI_ASSISTANT_ID,
        "customer": {"number": number},
        "assistantOverrides": overrides,
    }
    if VAPI_PHONE_NUMBER_ID:
        body["phoneNumberId"] = VAPI_PHONE_NUMBER_ID

    try:
        resp = await client.post(f"{VAPI_API}/call", json=body)
    except httpx.HTTPError as exc:
        log.error("Vapi call to ***%s failed: %s", number[-4:], exc)
        return {"phone": number, "call_id": f"failed_{uuid.uuid4().hex[:8]}", "status": "failed", "error": "Could not reach Vapi"}
    if resp.status_code >= 300:
        detail = resp.text[:300]
        log.error("Vapi rejected call to ***%s (%s): %s", number[-4:], resp.status_code, detail)
        return {"phone": number, "call_id": f"failed_{uuid.uuid4().hex[:8]}", "status": "failed", "error": f"Vapi {resp.status_code}: {detail}"}

    data = resp.json()
    call_id = str(data.get("id") or f"vapi_{uuid.uuid4().hex[:8]}")
    return {"phone": number, "call_id": call_id, "status": VAPI_STATUS.get(str(data.get("status")), "queued")}


@app.post("/api/outreach/call")
async def outreach(req: OutreachRequest) -> dict[str, Any]:
    if not VAPI_READY:
        raise HTTPException(503, "Vapi is not configured: set VAPI_API_KEY and VAPI_ASSISTANT_ID in backend/.env")
    if len(req.phone_numbers) > MAX_NUMBERS_PER_REQUEST:
        raise HTTPException(422, f"At most {MAX_NUMBERS_PER_REQUEST} numbers per request")

    system_prompt = req.system_prompt.strip() or SEED[req.mode]["plan"]["system_prompt"]
    campaign_id = f"cmp_{uuid.uuid4().hex[:10]}"
    calls: list[dict[str, Any]] = []
    to_dial: list[str] = []
    for raw in dict.fromkeys(n.strip() for n in req.phone_numbers if n.strip()):
        number = to_e164(raw)
        if number:
            to_dial.append(number)
        else:
            calls.append({"phone": raw, "call_id": f"invalid_{uuid.uuid4().hex[:8]}", "status": "failed", "error": "Not a valid phone number"})

    sem = asyncio.Semaphore(MAX_CONCURRENT_DIALS)
    async with httpx.AsyncClient(
        timeout=20, headers={"Authorization": f"Bearer {VAPI_API_KEY}"}
    ) as client:

        async def dial(number: str) -> dict[str, Any]:
            async with sem:
                return await start_vapi_call(client, number, req, campaign_id, system_prompt)

        calls += await asyncio.gather(*(dial(n) for n in to_dial))

    async with store_lock:
        for c in calls:
            if c["status"] != "failed":
                STORE["calls"][c["call_id"]] = {
                    "campaign_id": campaign_id,
                    "plan_id": req.plan_id,
                    "mode": req.mode,
                    "phone_last4": c["phone"][-4:],
                    "status": c["status"],
                    "created_at": now_iso(),
                }
        save_store()
    return {"campaign_id": campaign_id, "calls": calls}


# ==========================================================================
# Transcripts
# ==========================================================================

@app.get("/api/transcripts")
def list_transcripts(request: Request, mode: Mode = Query(...)) -> list[dict[str, Any]]:
    base = str(request.base_url)
    return [public_record(t, base) for t in transcripts_for(mode)]


@app.post("/api/transcripts", status_code=201)
async def ingest_transcript(record: dict[str, Any]) -> dict[str, str]:
    """Manually store a finished interview in the TranscriptRecord shape."""
    mode = record.get("mode")
    if mode not in MODES:
        raise HTTPException(422, "record.mode must be 'editorial' or 'growth'")
    for key in ("id", "first_name", "town", "duration_sec", "consent", "turns"):
        if key not in record:
            raise HTTPException(422, f"record.{key} is required")
    record = {k: v for k, v in record.items() if not k.startswith("_")}
    async with store_lock:
        STORE["transcripts"][mode] = [t for t in STORE["transcripts"][mode] if t["id"] != record["id"]]
        STORE["transcripts"][mode].insert(0, record)
        save_store()
    return {"id": record["id"]}


@app.get("/api/recordings/{transcript_id}")
async def recording(transcript_id: str, request: Request) -> StreamingResponse:
    """Proxy a Vapi recording so the browser can play it (non-presigned Vapi URLs are private)."""
    record = next(
        (t for m in MODES for t in STORE["transcripts"][m] if t["id"] == transcript_id), None
    )
    source = record.get("_recording_source") if record else None
    if not source:
        raise HTTPException(404, "No recording for this transcript")

    fwd = {"Range": request.headers["range"]} if "range" in request.headers else {}
    host = urlparse(source).hostname or ""
    client = httpx.AsyncClient(follow_redirects=True, timeout=30)
    upstream = await client.send(client.build_request("GET", source, headers=fwd), stream=True)
    # Only ever send our API key to Vapi's own hosts.
    if upstream.status_code in (401, 403) and VAPI_API_KEY and host.endswith("vapi.ai"):
        await upstream.aclose()
        upstream = await client.send(
            client.build_request("GET", source, headers={**fwd, "Authorization": f"Bearer {VAPI_API_KEY}"}),
            stream=True,
        )
    if upstream.status_code >= 400:
        await upstream.aclose()
        await client.aclose()
        raise HTTPException(502, f"Recording unavailable (upstream {upstream.status_code})")

    passthrough = {
        k: v
        for k, v in upstream.headers.items()
        if k.lower() in {"content-length", "content-range", "accept-ranges"}
    }

    async def body():
        try:
            async for chunk in upstream.aiter_bytes():
                yield chunk
        finally:
            await upstream.aclose()
            await client.aclose()

    return StreamingResponse(
        body(),
        status_code=upstream.status_code,
        media_type=upstream.headers.get("content-type", "audio/wav"),
        headers=passthrough,
    )


# ==========================================================================
# POST /api/webhook/vapi  (end-of-call-report)
# ==========================================================================

class ProbeOut(BaseModel):
    turn_index: int
    reason: str


class CallInfoOut(BaseModel):
    first_name: str | None = Field(description="Respondent's first name as THEY stated it; null if not stated.")
    last_initial: str | None = Field(description="Initial of a last name the respondent stated; null if not stated.")
    town: str | None = Field(description="Town the respondent lives in, as they stated it; null if not stated.")
    sentiment: Literal["positive", "neutral", "mixed", "negative"]
    quote_consent: Literal["verified", "anonymous"]
    consent_evidence: str = Field(description="The respondent's exact words answering the consent question, or empty.")
    probes: list[ProbeOut] = Field(description="AGENT turns that were adaptive follow-ups, not scripted questions.")


EXTRACT_SYSTEM = f"""\
You extract structured facts from an EaglePulse resident interview transcript.

{EAGLE_CONTEXT}

RULES
- first_name / last_initial / town: only what the RESIDENT said about themselves. Never guess
  from context, and never use names of other people they mention. Null if not stated.
- quote_consent is "verified" ONLY if the resident clearly said yes to being quoted by name
  and town (e.g. "yes", "sure, use my name"). Anything else (no, hesitation, "maybe",
  "just my town", no answer, call cut off) is "anonymous". consent_evidence: their exact words.
- sentiment: the resident's overall tone about the issues they raised.
- probes: indexes of AGENT turns that were adaptive follow-ups reacting to something specific
  the resident said (not the scripted main questions, greeting, or consent question), with a
  one-sentence reason naming what the resident said that triggered it."""


def _clean_text(value: Any) -> str:
    return str(value or "").strip()


def extract_turns(msg: dict[str, Any]) -> list[dict[str, Any]]:
    """Normalize Vapi messages into frontend TranscriptTurn objects."""
    artifact = msg.get("artifact") or {}
    raw = artifact.get("messages") or msg.get("messages") or []
    turns: list[dict[str, Any]] = []
    for m in raw:
        role = _clean_text(m.get("role")).lower()
        text = _clean_text(m.get("message") or m.get("content"))
        if not text:
            continue
        if role in {"bot", "assistant"}:
            speaker = "agent"
        elif role in {"user", "customer"}:
            speaker = "respondent"
        else:  # system prompt, tool calls, etc.
            continue
        t = m.get("secondsFromStart")
        t = round(float(t), 1) if isinstance(t, (int, float)) else (turns[-1]["t"] if turns else 0)
        if turns and turns[-1]["speaker"] == speaker:
            turns[-1]["text"] += " " + text  # merge fragments of one utterance
        else:
            turns.append({"speaker": speaker, "text": text, "t": t})

    if not turns:  # Fall back to the plain-text transcript ("AI: ...\nUser: ...").
        transcript = artifact.get("transcript") or msg.get("transcript") or ""
        for line in str(transcript).splitlines():
            who, _, text = line.partition(":")
            who = who.strip().lower()
            if not text.strip():
                continue
            speaker = "agent" if who in {"ai", "assistant", "bot"} else "respondent" if who in {"user", "customer"} else None
            if speaker:
                turns.append({"speaker": speaker, "text": text.strip(), "t": 0})
    return turns


def call_duration(msg: dict[str, Any], turns: list[dict[str, Any]]) -> float:
    if isinstance(msg.get("durationSeconds"), (int, float)):
        return float(msg["durationSeconds"])
    try:
        started = datetime.fromisoformat(str(msg["startedAt"]).replace("Z", "+00:00"))
        ended = datetime.fromisoformat(str(msg["endedAt"]).replace("Z", "+00:00"))
        return max(0.0, (ended - started).total_seconds())
    except (KeyError, ValueError):
        return float(turns[-1]["t"]) if turns else 0.0


def recording_source(msg: dict[str, Any]) -> str | None:
    artifact = msg.get("artifact") or {}
    url = artifact.get("recordingUrl") or msg.get("recordingUrl")
    rec = artifact.get("recording")
    if not url and isinstance(rec, dict):
        mono = rec.get("mono") if isinstance(rec.get("mono"), dict) else {}
        url = mono.get("combinedUrl") or rec.get("url")
    return str(url) if url else None


def call_metadata(msg: dict[str, Any]) -> dict[str, Any]:
    call = msg.get("call") or {}
    for candidate in (
        (call.get("assistantOverrides") or {}).get("metadata"),
        (msg.get("assistant") or {}).get("metadata"),
        call.get("metadata"),
    ):
        if isinstance(candidate, dict) and candidate.get("mode"):
            return candidate
    return {}


def format_town(town: str | None) -> str:
    town = (town or "").strip().rstrip(".")
    if not town:
        return "Berkshire County, MA"
    town = re.sub(r",?\s*(massachusetts|mass\.?|ma)$", "", town, flags=re.I).strip()
    return f"{town.title() if town.islower() else town}, MA"


async def extract_call_info(turns: list[dict[str, Any]]) -> CallInfoOut:
    numbered = "\n".join(
        f"[{i}] {'AGENT' if t['speaker'] == 'agent' else 'RESIDENT'} ({t['t']}s): {t['text']}"
        for i, t in enumerate(turns)
    )
    return await gemini_json(
        CallInfoOut,
        system=EXTRACT_SYSTEM,
        prompt=f"TRANSCRIPT\n{numbered}",
        thinking_budget=0,
        temperature=0.0,
    )


async def process_end_of_call(msg: dict[str, Any]) -> None:
    call = msg.get("call") or {}
    call_id = str(call.get("id"))
    record_id = f"vapi_{call_id}"
    if any(t["id"] == record_id for m in MODES for t in STORE["transcripts"][m]):
        log.info("Duplicate end-of-call-report for %s ignored", call_id)
        return

    meta = STORE["calls"].get(call_id) or call_metadata(msg)
    mode: Mode = meta.get("mode") if meta.get("mode") in MODES else DEFAULT_MODE
    turns = extract_turns(msg)

    if not any(t["speaker"] == "respondent" for t in turns):
        log.info("Call %s ended (%s) with no resident speech; not saved", call_id, msg.get("endedReason"))
        async with store_lock:
            if call_id in STORE["calls"]:
                STORE["calls"][call_id]["status"] = f"ended:{msg.get('endedReason') or 'no-answer'}"
                save_store()
        return

    info: CallInfoOut | None = None
    try:
        info = await extract_call_info(turns)
    except Exception as exc:  # noqa: BLE001 — never lose a call because extraction failed
        log.error("Gemini extraction failed for call %s; saving as anonymous for review: %s", call_id, exc)

    if info:
        for p in info.probes:
            if 0 <= p.turn_index < len(turns) and turns[p.turn_index]["speaker"] == "agent":
                turns[p.turn_index]["adaptive_probe"] = True
                turns[p.turn_index]["probe_reason"] = p.reason.strip()

    # Name attribution requires an explicit yes AND a stated first name.
    verified = bool(
        info and info.quote_consent == "verified" and info.first_name and info.consent_evidence.strip()
    )
    record: dict[str, Any] = {
        "id": record_id,
        "mode": mode,
        "first_name": info.first_name.strip().title() if verified and info else "Respondent",
        "last_initial": (info.last_initial or "").strip()[:1].upper() if verified and info else "",
        "town": format_town(info.town if info else None),
        "duration_sec": int(round(call_duration(msg, turns))),
        "sentiment": info.sentiment if info else "neutral",
        "consent": "verified" if verified else "anonymous",
        "channel": "web" if "web" in str(call.get("type", "")).lower() else "phone",
        "recording_url": None,
        "started_at": msg.get("startedAt") or call.get("startedAt") or now_iso(),
        "turns": turns,
        # Internal fields (stripped from API responses):
        "_call_id": call_id,
        "_campaign_id": meta.get("campaign_id"),
        "_ended_reason": msg.get("endedReason"),
        "_recording_source": recording_source(msg),
        "_consent_evidence": info.consent_evidence if info else "",
        "_needs_review": info is None,
        "_received_at": now_iso(),
    }
    async with store_lock:
        STORE["transcripts"][mode] = [t for t in STORE["transcripts"][mode] if t["id"] != record_id]
        STORE["transcripts"][mode].insert(0, record)
        if call_id in STORE["calls"]:
            STORE["calls"][call_id]["status"] = "completed"
        save_store()
    log.info(
        "Saved call %s (%s, %s, %ss, consent=%s)",
        call_id, mode, record["town"], record["duration_sec"], record["consent"],
    )


def webhook_authorized(request: Request, token: str | None) -> bool:
    if not VAPI_WEBHOOK_SECRET:
        return True
    candidates = [token, request.headers.get("x-vapi-secret")]
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        candidates.append(auth[7:].strip())
    return any(c and hmac.compare_digest(c, VAPI_WEBHOOK_SECRET) for c in candidates)


@app.post("/api/webhook/vapi")
async def vapi_webhook(
    request: Request, background: BackgroundTasks, token: str | None = Query(None)
) -> dict[str, Any]:
    if not webhook_authorized(request, token):
        raise HTTPException(401, "Invalid webhook secret")
    try:
        payload = await request.json()
    except json.JSONDecodeError as exc:
        raise HTTPException(400, "Body must be JSON") from exc
    msg = payload.get("message") if isinstance(payload, dict) else None
    if not isinstance(msg, dict):
        raise HTTPException(400, "Expected a Vapi server message: {\"message\": {...}}")

    kind = msg.get("type")
    if kind != "end-of-call-report":
        return {"ok": True, "ignored": kind}
    if not (msg.get("call") or {}).get("id"):
        raise HTTPException(400, "end-of-call-report is missing call.id")

    # Respond fast (Vapi times out at ~20s and doesn't retry); Gemini runs afterwards.
    background.add_task(process_end_of_call, msg)
    return {"ok": True, "queued": True}


# ==========================================================================
# POST /api/synthesize
# ==========================================================================

class SynthesizeRequest(BaseModel):
    mode: Mode
    transcript_ids: list[str] = []


class QuoteOut(BaseModel):
    transcript_id: str
    quote: str = Field(description="Exact words copied from ONE RESIDENT line of that transcript.")
    topic: str


class ThemeOut(BaseModel):
    label: str
    description: str
    respondent_count: int


class PitchOut(BaseModel):
    headline: str
    dek: str
    why_now: str
    beat: str
    town: str
    evidence: list[str]


class EditorialOut(BaseModel):
    pulse_summary: str
    themes: list[ThemeOut]
    quotes: list[QuoteOut]
    pitches: list[PitchOut]


class PriceBucketOut(BaseModel):
    label: str
    detail: str
    respondent_count: int


class ObjectionOut(BaseModel):
    label: str
    respondent_count: int


class CopyOut(BaseModel):
    placement: str
    current: str
    rewritten: str
    sourced_phrases: list[str] = Field(description="Exact resident phrases the rewrite borrows from.")


class GrowthOut(BaseModel):
    headline_finding: str
    willingness_to_pay: list[PriceBucketOut]
    objections: list[ObjectionOut]
    quotes: list[QuoteOut]
    copy_rewrites: list[CopyOut]
    copy_caveat: str


SHARED_SYNTH_RULES = """\
EVIDENCE RULES
- Use only what residents said in these transcripts. No outside facts, statistics, names,
  or events. If evidence is thin, say so plainly.
- respondent_count = number of DISTINCT transcripts that support the item.
- QUOTES: copy exact words from a single RESIDENT line (never an AGENT line). No edits, no
  ellipses, no stitching lines together; a contiguous excerpt of one or two sentences is fine.
  Up to 6 quotes, at most 2 per transcript, chosen to be vivid, specific, and representative.
  Skip any quote that names a private person other than the speaker.
- Never name residents in your own prose; refer to them by town ("a Lenox resident")."""

EDITORIAL_SYNTH_SYSTEM = f"""\
You are the EaglePulse analyst for The Berkshire Eagle newsroom. You read completed resident
voice interviews and write the newsroom brief.

{EAGLE_CONTEXT}

{SHARED_SYNTH_RULES}

OUTPUT
- pulse_summary: 120–170 words in newspaper voice for the "Voices of the Berkshires" brief.
- themes: 2–4, most common first.
- pitches: exactly 3 untapped story ideas an Eagle editor could assign, each grounded in
  specific calls. headline (newspaper style, at most 14 words), dek (one sentence), why_now
  (2–3 sentences citing what callers described), beat (e.g. "Public safety / Hill towns"),
  town (most relevant town or area), evidence (2–4 short bullets tied to the calls; no
  invented numbers)."""

GROWTH_SYNTH_SYSTEM = f"""\
You are the EaglePulse analyst for The Berkshire Eagle's subscription team. You read completed
resident voice interviews and write a subscription growth brief.

{EAGLE_CONTEXT}

{SHARED_SYNTH_RULES}

OUTPUT
- headline_finding: one sentence, the single most decision-relevant finding.
- willingness_to_pay: 3–5 buckets that partition the respondents (each respondent in exactly
  one bucket; counts sum to the number of transcripts), relative to {PRICE_POINT}. For example
  "Would pay {PRICE_POINT} as offered", "Would pay with a change", "Would pay less", "Would not
  pay". detail: the condition or reason in residents' own terms.
- objections: barriers ranked by respondent_count, labelled in residents' language.
- quotes: topic is a short label such as "Price anchor" or "Cancellation fear".
- copy_rewrites: 2–3 rewrites of Eagle subscription copy for placements such as "Paywall
  headline", "Offer terms line", "Newsletter sign-up". current: typical existing newspaper
  copy for that placement (a generic stand-in). rewritten: answers the objections residents
  named, in their language. sourced_phrases: 1–4 exact resident phrases it borrows.
- copy_caveat: one or two sentences telling the team which promises in the rewrites (pauses,
  prices, cancellation or login changes) must be checked against current subscription policy,
  and that "current" copy is a generic stand-in for the live copy."""


def _norm(text: str) -> str:
    text = text.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    text = text.replace("—", "-").replace("–", "-")
    return re.sub(r"\s+", " ", text).strip().lower()


def _strip_edges(text: str) -> str:
    return text.strip().strip("\"'“”‘’").strip()


def speaker_label(t: dict[str, Any]) -> str:
    town = re.sub(r",\s*MA$", "", t.get("town", "")).strip() or "Berkshire"
    if t.get("consent") == "verified" and t.get("first_name") and t["first_name"] != "Respondent":
        initial = (t.get("last_initial") or "").strip()
        return f"{t['first_name']} {initial}." if initial else t["first_name"]
    return f"A {town} resident"


def transcript_block(t: dict[str, Any]) -> str:
    lines = [
        f"### transcript_id={t['id']} | town={t['town']} | consent={t['consent']} | "
        f"sentiment={t['sentiment']} | {t['duration_sec']}s"
    ]
    lines += [
        f"[{tt.get('t', 0)}s] {'AGENT' if tt['speaker'] == 'agent' else 'RESIDENT'}: {tt['text']}"
        for tt in t["turns"]
    ]
    return "\n".join(lines)


def verify_quotes(
    quotes: list[QuoteOut], by_id: dict[str, dict[str, Any]], mode: Mode, base_url: str
) -> list[dict[str, Any]]:
    """Keep only quotes found verbatim in a resident turn; derive clip times from that turn."""
    out: list[dict[str, Any]] = []
    for q in quotes:
        t = by_id.get(q.transcript_id)
        text = _strip_edges(q.quote)
        if not t or len(text) < 8:
            continue
        turns = t["turns"]
        for i, turn in enumerate(turns):
            if turn["speaker"] == "respondent" and _norm(text) in _norm(turn["text"]):
                start = float(turn.get("t", 0))
                nxt = next((float(x.get("t", 0)) for x in turns[i + 1:] if float(x.get("t", 0)) > start), None)
                end = nxt if nxt is not None else float(t.get("duration_sec") or start + 15)
                pub = public_record(t, base_url)
                out.append({
                    "id": f"q_{mode[:2]}_{len(out) + 1}",
                    "transcript_id": t["id"],
                    "quote": text,
                    "topic": q.topic.strip(),
                    "town": t["town"],
                    "consent": t["consent"],
                    "speaker_label": speaker_label(t),
                    "clip_start": int(start),
                    "clip_end": int(round(end)),
                    "recording_url": pub.get("recording_url"),
                })
                break
        else:
            log.warning("Dropped non-verbatim quote for %s: %r", q.transcript_id, text[:80])
    return out


@app.post("/api/synthesize")
async def synthesize(req: SynthesizeRequest, request: Request) -> dict[str, Any]:
    pool = transcripts_for(req.mode)
    if req.transcript_ids:
        keep = set(req.transcript_ids)
        selected = [t for t in pool if t["id"] in keep]
        pool = selected or pool  # ids from the frontend's mock data won't match; use all
    if not pool:
        raise HTTPException(422, "No transcripts to synthesize yet")

    by_id = {t["id"]: t for t in pool}
    n = len(pool)
    base = str(request.base_url)
    prompt = f"{n} completed interviews follow.\n\n" + "\n\n".join(transcript_block(t) for t in pool)
    clamp = lambda c: max(0, min(n, int(c)))  # noqa: E731

    if req.mode == "editorial":
        ed = await gemini_json(EditorialOut, system=EDITORIAL_SYNTH_SYSTEM, prompt=prompt, thinking_budget=2048)
        return {
            "mode": "editorial",
            "generated_at": now_iso(),
            "respondent_total": n,
            "pulse_summary": ed.pulse_summary.strip(),
            "themes": [{**th.model_dump(), "respondent_count": clamp(th.respondent_count)} for th in ed.themes],
            "quotes": verify_quotes(ed.quotes, by_id, "editorial", base),
            "pitches": [p.model_dump() for p in ed.pitches[:3]],
        }

    gr = await gemini_json(GrowthOut, system=GROWTH_SYNTH_SYSTEM, prompt=prompt, thinking_budget=2048)
    resident_text = _norm(" ".join(tt["text"] for t in pool for tt in t["turns"] if tt["speaker"] == "respondent"))
    copy_items = []
    for c in gr.copy_rewrites[:3]:
        item = c.model_dump()
        item["sourced_phrases"] = [
            _strip_edges(p) for p in c.sourced_phrases if _norm(_strip_edges(p)) in resident_text
        ]
        copy_items.append(item)
    return {
        "mode": "growth",
        "generated_at": now_iso(),
        "respondent_total": n,
        "headline_finding": gr.headline_finding.strip(),
        "price_point": PRICE_POINT,
        "willingness_to_pay": [{**b.model_dump(), "respondent_count": clamp(b.respondent_count)} for b in gr.willingness_to_pay],
        "objections": [
            {**o.model_dump(), "respondent_count": clamp(o.respondent_count)}
            for o in sorted(gr.objections, key=lambda o: -o.respondent_count)
        ],
        "quotes": verify_quotes(gr.quotes, by_id, "growth", base),
        "copy": copy_items,
        "copy_caveat": gr.copy_caveat.strip(),
    }
