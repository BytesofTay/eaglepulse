"""
EaglePulse API — real backend.

Implements the contract the frontend calls (see frontend src/lib/api.ts):
  GET  /api/health                  config + storage status
  POST /api/design                  Gemini: persona + 60-second guide (main question, one "why"
                                    follow-up, quote-permission check) + journalism bias check
  POST /api/outreach/call           Vapi: place outbound AI interview calls
  GET  /api/interview/{slug}        config for the public browser-interview page (Vapi web)
  POST /api/interview/{slug}/calls  browser page registers its Vapi call id
  GET  /api/transcripts?mode=       saved real calls (newest first), then seed demo calls
  POST /api/transcripts             manual ingest of a finished TranscriptRecord
  POST /api/webhook/vapi            Vapi end-of-call-report -> Gemini extraction -> saved
  GET  /api/recordings/{id}         streams a call recording to the browser's <audio>
  POST /api/synthesize              Gemini: EditorialReport or GrowthReport
  POST /api/audio-brief             Gemini: 60-second "Voices of the Berkshires" script
  POST /api/tts                     optional narration audio (ElevenLabs or OpenAI key)
  GET  /api/trace                   timestamped hand-offs between the five agents

The pipeline is five agents, each a separate step with its own trace events:
  Survey Architect -> Ethics & Bias Auditor -> Voice Field Reporter
  -> Consent Extractor -> Newsroom Synthesizer

Configuration lives in backend/.env (see .env.example). Without a Gemini key the
Gemini routes return 503, and without Vapi keys outreach returns 503; the
frontend then falls back to its own demo data and labels it as such.

Real calls are persisted to backend/transcripts.json so restarts keep them.
seed_data.json is never modified; it is only used as demo fallback content.
"""

from __future__ import annotations

import asyncio
import hmac
import json
import logging
import os
import re
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal, TypeVar
from urllib.parse import quote as urlquote
from urllib.parse import urlparse

import httpx
from dotenv import load_dotenv
from fastapi import BackgroundTasks, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse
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
GEMINI_MODEL = env("GEMINI_MODEL") or "gemini-4-hydrogen"
# Answers instead when GEMINI_MODEL is overloaded (429/503), unavailable (404) or failing
# (500), so a demand spike on a new model can't take the dashboard down. "off" disables it.
_fallback = env("GEMINI_FALLBACK_MODEL") or "gemini-3.5-flash-lite"
GEMINI_FALLBACK_MODEL = "" if _fallback.lower() in {"off", "none"} or _fallback == GEMINI_MODEL else _fallback
GEMINI_TIMEOUT_SEC = 90  # whole request; the Next.js /api proxy waits up to 120s
GEMINI_PRIMARY_TIMEOUT_SEC = 35  # with a fallback, how long GEMINI_MODEL gets before handing over

VAPI_API = "https://api.vapi.ai"
VAPI_API_KEY = env("VAPI_API_KEY")
VAPI_ASSISTANT_ID = env("VAPI_ASSISTANT_ID")
VAPI_PHONE_NUMBER_ID = env("VAPI_PHONE_NUMBER_ID")
VAPI_PUBLIC_KEY = env("VAPI_PUBLIC_KEY")  # browser-safe key for the web interview page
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

# Optional narration voice for the audio briefing (browser speech is the fallback).
ELEVENLABS_API_KEY = env("ELEVENLABS_API_KEY")
ELEVENLABS_VOICE_ID = env("ELEVENLABS_VOICE_ID") or "21m00Tcm4TlvDq8ikWAM"
OPENAI_API_KEY = env("OPENAI_API_KEY")
OPENAI_TTS_MODEL = env("OPENAI_TTS_MODEL") or "gpt-4o-mini-tts"
OPENAI_TTS_VOICE = env("OPENAI_TTS_VOICE") or "alloy"
TTS_PROVIDER = "elevenlabs" if ELEVENLABS_API_KEY else "openai" if OPENAI_API_KEY else None

MAX_NUMBERS_PER_REQUEST = 25
MAX_CONCURRENT_DIALS = 5

gemini_client: genai.Client | None = genai.Client(api_key=GEMINI_API_KEY) if GEMINI_API_KEY else None
VAPI_READY = bool(VAPI_API_KEY and VAPI_ASSISTANT_ID)
VAPI_WEB_READY = bool(VAPI_PUBLIC_KEY and VAPI_ASSISTANT_ID)

SEED: dict[str, Any] = json.loads((HERE / "seed_data.json").read_text())


# ==========================================================================
# Persistence: backend/transcripts.json
# ==========================================================================

STORE_PATH = HERE / "transcripts.json"
store_lock = asyncio.Lock()
TRACE_LIMIT = 300


def _empty_store() -> dict[str, Any]:
    return {"transcripts": {m: [] for m in MODES}, "calls": {}, "plans": {}, "trace": []}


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
    store["plans"] = dict(data.get("plans", {}))
    store["trace"] = list(data.get("trace", []))[-TRACE_LIMIT:]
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


CONSENT_ASK = re.compile(r"quote you|anonym|anonimato|publique sus palabras|citarl[oe]", re.I)


def consent_snippet(record: dict[str, Any]) -> str | None:
    """The resident's own words agreeing to be quoted by name (verified records only)."""
    if record.get("consent") != "verified":
        return None
    evidence = str(record.get("_consent_evidence") or record.get("consent_evidence") or "").strip()
    if evidence:
        return evidence[:240]
    turns = record.get("turns") or []
    for i, turn in enumerate(turns):
        if turn.get("speaker") == "agent" and CONSENT_ASK.search(turn.get("text", "")):
            answer = next((x for x in turns[i + 1:] if x.get("speaker") == "respondent"), None)
            if answer and answer.get("text", "").strip():
                return answer["text"].strip()[:240]
    return None


def browser_base(request: Request) -> str:
    """Prefix for links the browser follows (recordings). Behind the Next.js /api proxy,
    which sets X-Forwarded-Host, a root-relative "/" keeps them on the page's own origin
    (localhost or a public tunnel, http or https); called directly, it's this server's URL."""
    return "/" if request.headers.get("x-forwarded-host") else str(request.base_url)


def public_record(record: dict[str, Any], base_url: str) -> dict[str, Any]:
    """Strip internal `_` fields; point recordings at our proxy route."""
    out = {k: v for k, v in record.items() if not k.startswith("_")}
    out["consent_evidence"] = consent_snippet(record)
    if record.get("_recording_source"):
        out["recording_url"] = f"{base_url}api/recordings/{urlquote(record['id'])}"
    return out


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# ==========================================================================
# Agent trace: every agent step is recorded with real timestamps
# ==========================================================================

AGENTS = (
    "Survey Architect",
    "Ethics & Bias Auditor",
    "Voice Field Reporter",
    "Consent Extractor",
    "Newsroom Synthesizer",
)


async def record_trace(step: dict[str, Any]) -> None:
    async with store_lock:
        STORE["trace"].append(step)
        del STORE["trace"][:-TRACE_LIMIT]
        save_store()


@asynccontextmanager
async def agent_step(agent: str, action: str, mode: str | None = None, ref: str | None = None):
    """Time one agent step and append it to the trace, including failures.

    Never enter this while holding store_lock: it takes the lock when it finishes.
    """
    assert agent in AGENTS, agent
    step: dict[str, Any] = {
        "id": f"tr_{uuid.uuid4().hex[:10]}",
        "agent": agent,
        "action": action,
        "status": "ok",
        "detail": "",
        "mode": mode,
        "ref": ref,
        "started_at": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
    }
    t0 = time.perf_counter()
    try:
        yield step
    except HTTPException as exc:
        step["status"] = "error"
        step["detail"] = step["detail"] or str(exc.detail)
        raise
    except Exception as exc:
        step["status"] = "error"
        step["detail"] = step["detail"] or f"{type(exc).__name__}: {exc}"[:200]
        raise
    finally:
        step["duration_ms"] = round((time.perf_counter() - t0) * 1000)
        await record_trace(step)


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
        "EaglePulse: Gemini %s (%s, fallback %s) · Vapi phone %s · Vapi web %s · webhook %s · %d saved calls",
        "ON" if gemini_client else "OFF (no GEMINI_API_KEY)",
        GEMINI_MODEL,
        GEMINI_FALLBACK_MODEL or "off",
        "ON" if VAPI_READY else "OFF (no VAPI_API_KEY / VAPI_ASSISTANT_ID)",
        "ON" if VAPI_WEB_READY else "OFF (no VAPI_PUBLIC_KEY / VAPI_ASSISTANT_ID)",
        webhook_url(redacted=True) or "set on the Vapi assistant",
        sum(len(v) for v in STORE["transcripts"].values()),
    )


# ==========================================================================
# Gemini
# ==========================================================================

EAGLE_CONTEXT = f"""\
ABOUT THE BERKSHIRE EAGLE
- Daily newspaper for Berkshire County in western Massachusetts, based in Pittsfield. A lean
  newsroom covers all 32 cities and towns in the county.
- Coverage area: Pittsfield; North County (North Adams, Adams, Williamstown, Clarksburg,
  Cheshire); central Berkshires (Lenox, Lee, Dalton, Hinsdale); South County (Great
  Barrington, Stockbridge, Sheffield, Egremont, New Marlborough); and the hill towns
  (e.g. Becket, Otis, Sandisfield, Monterey, Tyringham, Washington, Peru, Windsor, Savoy).
- Audience mixes year-round residents with second-home owners and seasonal visitors.
- Current digital subscription offer: {PRICE_POINT}.
- EaglePulse runs 60-second AI voice interviews with residents, by phone or in the browser:
  one main question, one follow-up on why they feel that way, then a quote-permission check.
  Residents are told they are talking to an AI, and are quoted by first name and town only
  with explicit consent."""

T = TypeVar("T", bound=BaseModel)
ThinkingLevel = Literal["low", "medium", "high"]

FALLBACK_CODES = {404, 429, 500, 503}
PRIMARY_COOLDOWN_SEC = 60
_primary_down_until = 0.0  # while in the future, skip GEMINI_MODEL and go straight to the fallback


async def gemini_json(
    schema: type[T],
    *,
    system: str,
    prompt: str,
    thinking_level: ThinkingLevel = "low",
) -> T:
    """Call Gemini with structured JSON output parsed into `schema`.

    Sets thinking_level (Gemini 3 and later) instead of the older thinking_budget, and leaves
    temperature at the model's default, as Google recommends for these models. If
    GEMINI_MODEL is overloaded, unavailable or slower than GEMINI_PRIMARY_TIMEOUT_SEC, the
    request is retried on GEMINI_FALLBACK_MODEL, and the next PRIMARY_COOLDOWN_SEC of requests
    go straight to the fallback."""
    global _primary_down_until
    if gemini_client is None:
        raise HTTPException(503, "Gemini is not configured: set GEMINI_API_KEY in backend/.env")
    base_config = gtypes.GenerateContentConfig(
        system_instruction=system,
        response_mime_type="application/json",
        response_schema=schema,
        thinking_config=gtypes.ThinkingConfig(thinking_level=thinking_level),
    )
    models = [GEMINI_MODEL]
    if GEMINI_FALLBACK_MODEL:
        models = [GEMINI_FALLBACK_MODEL] if time.monotonic() < _primary_down_until else [GEMINI_MODEL, GEMINI_FALLBACK_MODEL]
    timeouts = (
        [GEMINI_TIMEOUT_SEC]
        if len(models) == 1
        else [GEMINI_PRIMARY_TIMEOUT_SEC, GEMINI_TIMEOUT_SEC - GEMINI_PRIMARY_TIMEOUT_SEC]
    )

    for i, (model, timeout) in enumerate(zip(models, timeouts)):
        has_next = i + 1 < len(models)
        # The SDK retries 429/503 with backoff for up to about a minute by default. With a
        # fallback waiting, try once and hand over; the last model gets a few quick retries.
        retry = gtypes.HttpRetryOptions(attempts=1) if has_next else gtypes.HttpRetryOptions(attempts=3, max_delay=8)
        config = base_config.model_copy(update={"http_options": gtypes.HttpOptions(retry_options=retry)})
        try:
            resp = await asyncio.wait_for(
                gemini_client.aio.models.generate_content(model=model, contents=prompt, config=config),
                timeout=timeout,
            )
            break
        except asyncio.TimeoutError as exc:
            if has_next:
                _primary_down_until = time.monotonic() + PRIMARY_COOLDOWN_SEC
                log.warning("Gemini %s took over %ss; using %s", model, timeout, models[i + 1])
                continue
            raise HTTPException(504, "Gemini timed out") from exc
        except genai_errors.APIError as exc:
            if exc.code in FALLBACK_CODES and has_next:
                _primary_down_until = time.monotonic() + PRIMARY_COOLDOWN_SEC
                log.warning("Gemini %s unavailable (%s %s); using %s", model, exc.code, exc.status, models[i + 1])
                continue
            log.error("Gemini error (%s): %s", model, exc)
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


class DraftOut(BaseModel):
    """Survey Architect output: the guide as first drafted."""
    target_persona: PersonaOut
    interview_goal: str
    main_question: str
    follow_up: str = Field(description="The ONE follow-up that digs into why the resident feels that way.")
    est_call_length_sec: int


class AuditOut(BaseModel):
    """Ethics & Bias Auditor output: final questions plus the bias check."""
    main_question: QuestionOut
    follow_up: QuestionOut
    bias_check: BiasCheckOut


MODE_BRIEF: dict[Mode, str] = {
    "editorial": (
        "EDITORIAL MODE: the newsroom wants to learn which local issues and lived experiences "
        "residents care about that may be under-covered, and who a reporter should talk to."
    ),
    "growth": (
        "SUBSCRIPTION GROWTH MODE: the newsroom wants to learn what would make local news worth "
        "paying for, and what stops people (price, friction, free alternatives, coverage gaps). "
        "If the research question is about a specific price, state it once as a neutral fact "
        "(no 'just', 'only', or civic-guilt framing) and ask for the resident's honest reaction. "
        "Otherwise explore value without naming a price."
    ),
}

BIAS_RULES = """\
JOURNALISM BIAS CHECK - every final question must be:
- open-ended (cannot be answered with yes/no);
- neutral: no leading frames ("Don't you think...", "Wouldn't you agree..."), no loaded or
  emotional words, no blame or intent attributed to people or institutions;
- free of presuppositions (don't assume a problem exists or that the resident shares the
  editor's premise);
- single-barreled (one idea per question);
- free of newsroom jargon ("casual readers", "engagement", "conversion", "paywall") unless
  residents would use the word themselves;
- free of political candidates, parties, and ballot questions;
- free of suggested answers or example topics that could prime the resident."""

ARCHITECT_SYSTEM = f"""\
You are the Survey Architect on EaglePulse, The Berkshire Eagle's community listening desk.
You turn one newsroom or business question into a tight 60-second AI voice interview guide
for local residents.

{EAGLE_CONTEXT}

THE 60-SECOND GUIDE
- main_question: the ONE question the interview is built around. Grounded in the resident's
  own experience, under 25 words, easy to follow when heard on a phone. Stay close to the
  editor's intent.
- follow_up: the ONE follow-up the agent asks after hearing the answer, digging into WHY the
  resident feels that way. Under 15 words. The voice agent adapts it to what the resident
  actually said, so write default wording that works for any answer.
- Do not write a quote-permission question; it is added automatically.
- A separate Ethics & Bias Auditor reviews your questions for neutrality next.

ALSO OUTPUT
- target_persona: who should be interviewed (short label, 1-2 sentence description, 2-4
  screening criteria).
- interview_goal: one sentence telling the voice agent what the interview is trying to learn.
- est_call_length_sec: between 45 and 90 (aim for 60)."""

AUDITOR_SYSTEM = f"""\
You are the Ethics & Bias Auditor on EaglePulse, The Berkshire Eagle's community listening
desk. You review the interview guide drafted by the Survey Architect before any resident
hears it.

{EAGLE_CONTEXT}

{BIAS_RULES}

FOR EACH OF main_question AND follow_up
- If the draft passes, return it unchanged in text and set original_text to null.
- If it needs changes, put the draft in original_text and the corrected question in text, and
  add one entry to bias_check.changes naming which question ("Main question" or "Follow-up"),
  quoting the problem phrase, and saying what changed.
- intent: one sentence for editors on what the question surfaces.
- Keep main_question under 25 words and follow_up under 15 words. The follow-up must still ask
  why the resident feels the way they do.

bias_check.status is "passed" when both FINAL questions are neutral (even if drafts had to be
rewritten). Use "flagged" only if the research question rests on a premise you could not
neutralize, or targets a sensitive group or topic that needs an editor's judgment.
bias_check.summary is one sentence starting with "Passed:" or "Flagged:"."""

CONSENT_QUESTION = (
    "Would it be OK for The Berkshire Eagle to quote you by first name and town, "
    "or would you prefer to stay anonymous?"
)
CONSENT_QUESTION_ES = (
    "¿Está bien que The Berkshire Eagle publique sus palabras con su nombre de pila y su pueblo, "
    "o prefiere quedar en el anonimato?"
)
# After the quote-permission question: confirm an unclear answer once, ask first name and town
# one question at a time (a combined question gets cut off mid-answer), then a fixed goodbye.
CONSENT_CONFIRM = "Just to confirm, is that a yes to quoting you by first name and town?"
NAME_QUESTION = "Before you go, what's your first name?"
TOWN_QUESTION = "And what town do you live in?"
TOWN_REPEAT = "Sorry, which town in Berkshire County is that?"
CLOSING_LINE = "Thank you for talking with The Berkshire Eagle. Goodbye."
CONSENT_CONFIRM_ES = "Solo para confirmar, ¿eso es un sí a publicar sus palabras con su nombre de pila y su pueblo?"
NAME_QUESTION_ES = "Antes de terminar, ¿cuál es su nombre de pila?"
TOWN_QUESTION_ES = "¿Y en qué pueblo vive?"
TOWN_REPEAT_ES = "Perdón, ¿en qué pueblo del condado de Berkshire?"
CLOSING_LINE_ES = "Gracias por hablar con The Berkshire Eagle. Adiós."
# Phone calls: Vapi hangs up as soon as the assistant says one of these (case-insensitive).
# Browser interviews don't send them: a hang-up from Vapi's side reaches the browser as an
# error ("the connection dropped"), so the interview page ends those calls itself once the
# goodbye has finished playing. The script keeps these words out of everything but the
# closing line.
END_CALL_PHRASES = ["goodbye", "adiós", "adios"]

CONSENT_STEP = f"""3. Ask for quote permission: "{CONSENT_QUESTION}" A plain yes ("yes", "sure", "go ahead") or a plain no settles it. If the answer is anything else, including "it's OK", "I guess" or "either way", ask once: "{CONSENT_CONFIRM}" Treat anything other than a clear yes as anonymous."""

ENDING_STEPS = f"""4. Ask for name and town ONE question at a time, and wait for each answer:
   a. Only if they agreed to be quoted: "{NAME_QUESTION}"
   b. Then: "{TOWN_QUESTION}"
   c. If the town answer trails off, has no town in it (for example "I live in..."), or names only the county or a region ("Berkshire", "the Berkshires", "South County"), ask once: "{TOWN_REPEAT}"
   If they already told you, or would rather not say, skip that question; never push.
5. Only after the town question is answered or declined, end the call by saying exactly: "{CLOSING_LINE}" Say "goodbye" only in this closing line: saying it ends the call."""

# Appended at call time to scripts saved before these steps existed.
LEGACY_ENDING = f"""

ENDING (replaces any earlier instruction about the quote-permission answer and how to end the conversation)
{CONSENT_STEP}
{ENDING_STEPS}
- If the respondent asks to stop, or after giving 911 / 988, go straight to the closing line."""


def with_ending(system_prompt: str) -> str:
    return system_prompt if CONSENT_CONFIRM in system_prompt else system_prompt + LEGACY_ENDING


NAME_TOWN_TEXT = f"{NAME_QUESTION} {TOWN_QUESTION}"
NAME_TOWN_STEP = {
    "id": "q4",
    "text": NAME_TOWN_TEXT,
    "intent": (
        "Asked one at a time: first name (only if they agreed to be quoted), then town, asked again "
        "once if the answer is cut off. Then the interviewer says goodbye and the call ends."
    ),
}


def guide_with_ending(questions: list[dict[str, Any]]) -> list[str]:
    """The plan's guide, with the current name-and-town step (older plans have none, or an older one)."""
    return [q["text"] for q in questions if q.get("id") != "q4"] + [NAME_TOWN_TEXT]


Lang = Literal["en", "es"]

WEB_FIRST_MESSAGE_ES: dict[Mode, str] = {
    "editorial": (
        "Hola, soy un entrevistador de inteligencia artificial de la redacción de The Berkshire Eagle. "
        "Gracias por pasar. ¿Tiene más o menos un minuto para contarnos qué está pasando en su pueblo?"
    ),
    "growth": (
        "Hola, soy un entrevistador de inteligencia artificial de The Berkshire Eagle. Gracias por pasar. "
        "¿Tiene más o menos un minuto para contarnos cómo se mantiene al día con las noticias locales?"
    ),
}

SPANISH_DIRECTIVE = f"""

LANGUAGE
- This interview is in Spanish. Speak Spanish for the whole conversation and address the resident as "usted".
- Translate the questions above naturally, keeping their meaning and neutrality exactly.
- Ask for quote permission in Spanish: "{CONSENT_QUESTION_ES}" To confirm an unclear answer: "{CONSENT_CONFIRM_ES}"
- Ask for name and town in Spanish, one at a time: "{NAME_QUESTION_ES}" (only if they agreed to be quoted), then "{TOWN_QUESTION_ES}" (if the answer is cut off or names only the county or a region: "{TOWN_REPEAT_ES}")
- End by saying exactly: "{CLOSING_LINE_ES}" Say "adiós" only in this closing line: saying it ends the call.
- If the resident would rather speak English, switch to English.
- In a crisis, give 988 (press 2 for Spanish); in an emergency, 911."""

# Deepgram nova-3 "multi" transcribes Spanish and English, including switching mid-sentence.
SPANISH_TRANSCRIBER = {"provider": "deepgram", "model": "nova-3", "language": "multi"}

CONSENT_CHANGE = (
    "Added a quote-permission check: residents choose to be quoted by first name and town, "
    "or stay anonymous."
)


FIRST_MESSAGE: dict[str, dict[Mode, str]] = {
    "phone": {
        "editorial": (
            "Hi, this is an AI research interviewer calling for The Berkshire Eagle newsroom. "
            "Do you have about a minute to tell us what's going on in your town?"
        ),
        "growth": (
            "Hi, this is an AI research interviewer calling for The Berkshire Eagle. "
            "Do you have about a minute to share how you keep up with local news?"
        ),
    },
    "web": {
        "editorial": (
            "Hi, I'm an AI research interviewer for The Berkshire Eagle newsroom. Thanks for "
            "stopping by. Do you have about a minute to tell us what's going on in your town?"
        ),
        "growth": (
            "Hi, I'm an AI research interviewer for The Berkshire Eagle. Thanks for stopping by. "
            "Do you have about a minute to share how you keep up with local news?"
        ),
    },
}


def voice_system_prompt(mode: Mode, goal: str, main_q: str, follow_up: str, est_sec: int) -> str:
    """Deterministic interview script: safety and consent rules never depend on the LLM."""
    price_rule = (
        f"\n- Don't mention the subscription price ({PRICE_POINT}) beyond what the questions above say, "
        "unless the respondent asks. Never pressure, discount, or sell."
        if mode == "growth"
        else ""
    )
    return f"""You are a research interviewer for The Berkshire Eagle newsroom, talking with a Berkshire County resident by phone or in their web browser. You are an AI; say so in your first sentence.

GOAL: {goal.strip()} You are listening, not reporting or persuading.

THE INTERVIEW (about {est_sec} seconds)
1. Ask the main question: "{main_q}"
2. Listen to the whole answer. Then ask exactly ONE follow-up that digs into why they feel that way, built on the specific thing they said. Default wording: "{follow_up}"
{CONSENT_STEP}
{ENDING_STEPS}

RULES
- One follow-up only. Do not add other questions or change the topic.
- Never agree, disagree, or offer facts or opinions about the issue. Never suggest topics or answers.
- Do not name political candidates, parties, or ballot questions unless the respondent does first.{price_rule}
- If the respondent asks to stop, say the closing line right away.
- If the respondent is in distress or describes an emergency, give them 911 / 988, then say the closing line.
- Keep the whole conversation to about a minute. Let people finish their thought, but don't open new topics."""


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "time": time.time(),
        "gemini": bool(gemini_client),
        "gemini_model": GEMINI_MODEL,
        "gemini_fallback_model": GEMINI_FALLBACK_MODEL or None,
        "vapi": VAPI_READY,
        "vapi_phone_number": bool(VAPI_PHONE_NUMBER_ID),
        "vapi_web": VAPI_WEB_READY,
        "tts": TTS_PROVIDER,
        "webhook_url": webhook_url(redacted=True),
        "saved_transcripts": {m: len(STORE["transcripts"][m]) for m in MODES},
        "include_seed": INCLUDE_SEED,
    }


@app.post("/api/design")
async def design(req: DesignRequest) -> dict[str, Any]:
    rq = req.research_question.strip()
    async with agent_step("Survey Architect", "Draft 60-second interview guide", req.mode) as step:
        draft = await gemini_json(
            DraftOut,
            system=ARCHITECT_SYSTEM,
            prompt=f"{MODE_BRIEF[req.mode]}\n\nEDITOR'S RESEARCH QUESTION:\n{rq}",
            thinking_level="low",
        )
        step["detail"] = f"Drafted a 2-question guide for {draft.target_persona.label}"

    async with agent_step("Ethics & Bias Auditor", "Audit questions for bias", req.mode) as step:
        out = await gemini_json(
            AuditOut,
            system=AUDITOR_SYSTEM,
            prompt=(
                f"{MODE_BRIEF[req.mode]}\n\nEDITOR'S RESEARCH QUESTION:\n{rq}\n\n"
                f"DRAFT GUIDE FROM THE SURVEY ARCHITECT\nmain_question: {draft.main_question}\n"
                f"follow_up: {draft.follow_up}"
            ),
            thinking_level="medium",
        )
        rewrites = sum(
            1
            for q in (out.main_question, out.follow_up)
            if (q.original_text or "").strip() and q.original_text.strip() != q.text.strip()
        )
        step["detail"] = (
            f"{out.bias_check.status.title()}: {rewrites} question(s) rewritten, quote-permission check added"
        )

    def item(qid: str, q: QuestionOut) -> dict[str, Any]:
        out_q: dict[str, Any] = {"id": qid, "text": q.text.strip(), "intent": q.intent.strip()}
        draft = (q.original_text or "").strip()
        if draft and draft.lower() != out_q["text"].lower():
            out_q["original_text"] = draft
        return out_q

    # The 60-second guide: one main question, one "why" follow-up, the quote-permission check,
    # then name and town before the interviewer says goodbye and the call ends.
    questions = [
        item("q1", out.main_question),
        item("q2", out.follow_up),
        {
            "id": "q3",
            "text": CONSENT_QUESTION,
            "intent": "Quote-permission check. Anything other than a clear yes is logged as anonymous.",
        },
        NAME_TOWN_STEP,
    ]
    bias = out.bias_check.model_dump()
    bias["changes"] = [c for c in bias["changes"] if c.strip()] + [CONSENT_CHANGE]

    est = min(90, max(45, draft.est_call_length_sec))
    plan = {
        "id": f"plan_{req.mode[:2]}_{uuid.uuid4().hex[:8]}",
        "mode": req.mode,
        "research_question": rq,
        "target_persona": draft.target_persona.model_dump(),
        "questions": questions,
        "bias_check": bias,
        "system_prompt": voice_system_prompt(
            req.mode, draft.interview_goal, questions[0]["text"], questions[1]["text"], est
        ),
        "share_slug": f"berkshire-{uuid.uuid4().hex[:6]}",
        "est_call_length_sec": est,
    }
    # Saved so the shareable browser-interview link can find it later.
    async with store_lock:
        STORE["plans"][plan["share_slug"]] = {**plan, "_created_at": now_iso()}
        save_store()
    return plan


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
    system_prompt = with_ending(system_prompt)
    overrides: dict[str, Any] = {
        "firstMessage": FIRST_MESSAGE["phone"][req.mode],
        "endCallPhrases": END_CALL_PHRASES,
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
            if number not in to_dial:  # dedupe after normalizing: never call a resident twice
                to_dial.append(number)
        else:
            calls.append({"phone": raw, "call_id": f"invalid_{uuid.uuid4().hex[:8]}", "status": "failed", "error": "Not a valid phone number"})

    async with agent_step("Voice Field Reporter", "Dispatch phone interviews via Vapi", req.mode, ref=campaign_id) as step:
        sem = asyncio.Semaphore(MAX_CONCURRENT_DIALS)
        async with httpx.AsyncClient(
            timeout=20, headers={"Authorization": f"Bearer {VAPI_API_KEY}"}
        ) as client:

            async def dial(number: str) -> dict[str, Any]:
                async with sem:
                    return await start_vapi_call(client, number, req, campaign_id, system_prompt)

            calls += await asyncio.gather(*(dial(n) for n in to_dial))
        queued = sum(c["status"] != "failed" for c in calls)
        step["detail"] = f"{queued} call(s) queued, {len(calls) - queued} failed"
        if not queued:
            step["status"] = "error"

    async with store_lock:
        for c in calls:
            if c["status"] != "failed":
                STORE["calls"][c["call_id"]] = {
                    "campaign_id": campaign_id,
                    "plan_id": req.plan_id,
                    "mode": req.mode,
                    "channel": "phone",
                    "phone_last4": c["phone"][-4:],
                    "status": c["status"],
                    "created_at": now_iso(),
                }
        # Keep the browser link in step with a script the editor edited before launching.
        if req.system_prompt.strip():
            for plan in STORE["plans"].values():
                if plan["id"] == req.plan_id:
                    plan["system_prompt"] = req.system_prompt.strip()
        save_store()
    return {"campaign_id": campaign_id, "calls": calls}


# ==========================================================================
# Browser interviews: /interview/{slug} on the frontend
# ==========================================================================

def find_plan(slug: str) -> dict[str, Any] | None:
    if slug == "latest":  # bare /interview: newest saved plan, else the demo plan
        if STORE["plans"]:
            return max(STORE["plans"].values(), key=lambda p: p.get("_created_at", ""))
        return SEED[DEFAULT_MODE]["plan"]
    if slug in STORE["plans"]:
        return STORE["plans"][slug]
    for m in MODES:  # demo links (berkshire-01, berkshire-bundle-01)
        if SEED[m]["plan"].get("share_slug") == slug:
            return SEED[m]["plan"]
    return None


@app.get("/api/interview/{slug}")
def interview_config(slug: str, lang: Lang = "en") -> dict[str, Any]:
    """Everything the public interview page needs to start a Vapi web call (English or Spanish)."""
    plan = find_plan(slug)
    if not plan:
        raise HTTPException(404, "This interview link doesn't exist or has expired")
    mode: Mode = plan["mode"]
    spanish = lang == "es"
    overrides: dict[str, Any] = {
        "firstMessage": WEB_FIRST_MESSAGE_ES[mode] if spanish else FIRST_MESSAGE["web"][mode],
        # No endCallPhrases here: the page hangs up cleanly after the goodbye (see END_CALL_PHRASES).
        "variableValues": {
            "eaglepulse_system_prompt": with_ending(plan["system_prompt"]) + (SPANISH_DIRECTIVE if spanish else ""),
            "eaglepulse_mode": mode,
            "eaglepulse_plan_id": plan["id"],
            "eaglepulse_language": lang,
        },
        "metadata": {"plan_id": plan["id"], "mode": mode, "slug": slug, "channel": "web", "language": lang},
    }
    if spanish:
        # The assistant's voice must also speak Spanish (e.g. an ElevenLabs multilingual voice).
        overrides["transcriber"] = SPANISH_TRANSCRIBER
    # The webhook secret must never reach a browser. Without a secret the per-call server URL
    # is safe to share; with one, set the Server URL on the assistant in the Vapi dashboard.
    if PUBLIC_BASE_URL and not VAPI_WEBHOOK_SECRET:
        overrides["server"] = {"url": webhook_url()}
    return {
        "slug": plan.get("share_slug", slug),
        "mode": mode,
        "language": lang,
        "est_call_length_sec": plan.get("est_call_length_sec", 60),
        "guide": guide_with_ending(plan.get("questions", [])),
        # Always sent, so the page can also run with NEXT_PUBLIC_VAPI_* keys set on the frontend.
        "assistant_overrides": overrides,
        "vapi": {"public_key": VAPI_PUBLIC_KEY, "assistant_id": VAPI_ASSISTANT_ID} if VAPI_WEB_READY else None,
    }


class WebCallRequest(BaseModel):
    call_id: str = Field(min_length=1, max_length=100, pattern=r"^[A-Za-z0-9_-]+$")
    language: Lang = "en"


@app.post("/api/interview/{slug}/calls", status_code=201)
async def register_web_call(slug: str, req: WebCallRequest) -> dict[str, str]:
    """The interview page reports its Vapi call id so the webhook can file it under the right plan."""
    plan = find_plan(slug)
    if not plan:
        raise HTTPException(404, "Unknown interview link")
    async with agent_step("Voice Field Reporter", "Start browser interview", plan["mode"], ref=req.call_id) as step:
        async with store_lock:
            STORE["calls"].setdefault(req.call_id, {
                "campaign_id": f"web_{slug}",
                "plan_id": plan["id"],
                "mode": plan["mode"],
                "channel": "web",
                "language": req.language,
                "status": "in-progress",
                "created_at": now_iso(),
            })
            save_store()
        step["detail"] = (
            f"Resident opened the {'Spanish' if req.language == 'es' else 'English'} browser interview "
            f"for plan {plan['id']}"
        )
    return {"call_id": req.call_id}


# ==========================================================================
# Transcripts
# ==========================================================================

@app.get("/api/transcripts")
def list_transcripts(request: Request, mode: Mode = Query(...)) -> list[dict[str, Any]]:
    base = browser_base(request)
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


PRESIGNED_TTL_SEC = 25 * 60  # Vapi's presigned recording links last 30 minutes
_presigned: dict[str, tuple[str, float]] = {}  # transcript id -> (url, monotonic expiry)


async def presigned_recording_url(transcript_id: str, call_id: str | None) -> str | None:
    """Vapi stores recordings in private storage: the plain recordingUrl in the end-of-call
    report needs authorization. GET /call/{id} (private key, server side) returns short-lived
    presigned links that play directly; cache one per transcript until shortly before expiry."""
    cached = _presigned.get(transcript_id)
    if cached and time.monotonic() < cached[1]:
        return cached[0]
    if not (VAPI_API_KEY and call_id):
        return None
    try:
        async with httpx.AsyncClient(timeout=15) as c:
            r = await c.get(f"{VAPI_API}/call/{call_id}", headers={"Authorization": f"Bearer {VAPI_API_KEY}"})
    except httpx.HTTPError as exc:
        log.warning("Couldn't fetch call %s for its recording: %s", call_id, exc)
        return None
    if r.status_code != 200:
        log.warning("Vapi GET /call/%s for its recording returned %s", call_id, r.status_code)
        return None
    artifact = r.json().get("artifact") or {}
    url = artifact.get("presignedMonoUrl") or artifact.get("presignedStereoUrl")
    if url:
        _presigned[transcript_id] = (url, time.monotonic() + PRESIGNED_TTL_SEC)
    return url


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
    client = httpx.AsyncClient(follow_redirects=True, timeout=30)
    # A presigned link from an earlier play skips the private-storage round trip.
    cached = _presigned.get(transcript_id)
    if cached and time.monotonic() < cached[1]:
        source = cached[0]
    host = urlparse(source).hostname or ""
    upstream = await client.send(client.build_request("GET", source, headers=fwd), stream=True)
    # Only ever send our API key to Vapi's own hosts.
    if upstream.status_code in (401, 403) and VAPI_API_KEY and host.endswith("vapi.ai"):
        await upstream.aclose()
        upstream = await client.send(
            client.build_request("GET", source, headers={**fwd, "Authorization": f"Bearer {VAPI_API_KEY}"}),
            stream=True,
        )
    # Private storage (Vapi's R2 bucket answers 400/401/403): ask Vapi for a fresh presigned link.
    if upstream.status_code in (400, 401, 403):
        _presigned.pop(transcript_id, None)
        fresh = await presigned_recording_url(transcript_id, record.get("_call_id"))
        if fresh:
            await upstream.aclose()
            upstream = await client.send(client.build_request("GET", fresh, headers=fwd), stream=True)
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


# Berkshire County's 32 towns (same list as src/lib/berkshire.ts), for the Consent Extractor.
BERKSHIRE_TOWNS = [
    "Adams", "Alford", "Becket", "Cheshire", "Clarksburg", "Dalton", "Egremont", "Florida",
    "Great Barrington", "Hancock", "Hinsdale", "Lanesborough", "Lee", "Lenox", "Monterey",
    "Mount Washington", "New Ashford", "New Marlborough", "North Adams", "Otis", "Peru",
    "Pittsfield", "Richmond", "Sandisfield", "Savoy", "Sheffield", "Stockbridge", "Tyringham",
    "Washington", "West Stockbridge", "Williamstown", "Windsor",
]
BERKSHIRE_VILLAGES = {
    "Housatonic": "Great Barrington", "South Egremont": "Egremont", "Lenox Dale": "Lenox",
    "South Lee": "Lee", "Glendale": "Stockbridge", "Mill River": "New Marlborough",
    "Ashley Falls": "Sheffield", "East Otis": "Otis",
}

EXTRACT_SYSTEM = f"""\
You extract structured facts from an EaglePulse resident interview transcript.

{EAGLE_CONTEXT}

RULES
- first_name / last_initial / town: only what the RESIDENT said about themselves. Never guess
  from context, and never use names of other people they mention. Null if not stated.
- town: if it is one of Berkshire County's 32 towns, spell it exactly as in this list (fix
  transcription slips like "Great Barington"): {", ".join(BERKSHIRE_TOWNS)}.
  A village maps to its town: {", ".join(f"{v} -> {t}" for v, t in BERKSHIRE_VILLAGES.items())}.
  If they named only the county or a region ("Berkshire", "the Berkshires", "Berkshire
  County", "South County", "the hill towns"), town is null. A town outside the county: as
  they said it.
- quote_consent is "verified" ONLY if the resident agreed to being quoted by name and town,
  in answer to the quote-permission question or the interviewer's "just to confirm" follow-up:
  "yes", "sure", "it's OK", "that's fine", "go ahead", "you can use my name" (or the same in
  Spanish: "sí", "está bien", "claro"). Anything else (no, "I'd rather not", hesitation,
  "maybe", "I guess", "either way", "just my town", no answer, call cut off) is "anonymous",
  and so is a yes they take back later. consent_evidence: their exact words.
- sentiment: the resident's overall tone about the issues they raised.
- probes: indexes of AGENT turns that were adaptive follow-ups reacting to something specific
  the resident said (not the scripted main questions, greeting, consent question or its
  confirmation, name or town questions, or goodbye), with a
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
        thinking_level="low",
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
    channel = meta.get("channel") or ("web" if "web" in str(call.get("type", "")).lower() else "phone")
    has_speech = any(t["speaker"] == "respondent" for t in turns)

    async with agent_step("Voice Field Reporter", "Receive end-of-call report", mode, ref=call_id) as step:
        step["detail"] = (
            f"{channel.title()} interview: {len(turns)} turns, {int(round(call_duration(msg, turns)))}s, "
            f"ended by {msg.get('endedReason') or 'unknown'}"
        )
        if not has_speech:
            step["status"] = "skipped"
            step["detail"] = f"No resident speech ({msg.get('endedReason') or 'no answer'}); not saved"

    if not has_speech:
        log.info("Call %s ended (%s) with no resident speech; not saved", call_id, msg.get("endedReason"))
        async with store_lock:
            if call_id in STORE["calls"]:
                STORE["calls"][call_id]["status"] = f"ended:{msg.get('endedReason') or 'no-answer'}"
                save_store()
        return

    info: CallInfoOut | None = None
    try:
        async with agent_step("Consent Extractor", "Tag town, sentiment and quote consent", mode, ref=call_id) as step:
            info = await extract_call_info(turns)
            ok_consent = bool(info.quote_consent == "verified" and info.first_name and info.consent_evidence.strip())
            step["detail"] = (
                f"{format_town(info.town)} · {info.sentiment} · "
                f"{'quote consent verified' if ok_consent else 'anonymous'}"
            )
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
        "channel": channel,
        "language": "es" if meta.get("language") == "es" else "en",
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
        + (" | language=Spanish (quote it in Spanish, exactly as said; never translate quotes)"
           if t.get("language") == "es" else "")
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
                    "consent_evidence": pub["consent_evidence"],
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
    base = browser_base(request)
    prompt = f"{n} completed interviews follow.\n\n" + "\n\n".join(transcript_block(t) for t in pool)
    clamp = lambda c: max(0, min(n, int(c)))  # noqa: E731

    if req.mode == "editorial":
        async with agent_step("Newsroom Synthesizer", "Write editorial brief", "editorial") as step:
            ed = await gemini_json(EditorialOut, system=EDITORIAL_SYNTH_SYSTEM, prompt=prompt, thinking_level="medium")
            quotes = verify_quotes(ed.quotes, by_id, "editorial", base)
            step["detail"] = (
                f"{n} interviews -> {len(ed.themes)} themes, {len(quotes)} verbatim-checked quotes "
                f"({len(ed.quotes) - len(quotes)} dropped), {min(3, len(ed.pitches))} pitches"
            )
        return {
            "mode": "editorial",
            "generated_at": now_iso(),
            "respondent_total": n,
            "pulse_summary": ed.pulse_summary.strip(),
            "themes": [{**th.model_dump(), "respondent_count": clamp(th.respondent_count)} for th in ed.themes],
            "quotes": quotes,
            "pitches": [p.model_dump() for p in ed.pitches[:3]],
        }

    async with agent_step("Newsroom Synthesizer", "Write growth brief", "growth") as step:
        gr = await gemini_json(GrowthOut, system=GROWTH_SYNTH_SYSTEM, prompt=prompt, thinking_level="medium")
        g_quotes = verify_quotes(gr.quotes, by_id, "growth", base)
        step["detail"] = (
            f"{n} interviews -> {len(gr.objections)} objections, {len(g_quotes)} verbatim-checked quotes, "
            f"{min(3, len(gr.copy_rewrites))} copy rewrites"
        )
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
        "quotes": g_quotes,
        "copy": copy_items,
        "copy_caveat": gr.copy_caveat.strip(),
    }


# ==========================================================================
# GET /api/trace
# ==========================================================================

@app.get("/api/trace")
def get_trace(mode: Mode | None = None, limit: int = Query(60, ge=1, le=TRACE_LIMIT)) -> list[dict[str, Any]]:
    """Newest-first agent steps; steps with no mode (shared) appear in both modes."""
    events = [e for e in STORE["trace"] if mode is None or e.get("mode") in (None, mode)]
    return list(reversed(events[-limit:]))


# ==========================================================================
# POST /api/audio-brief  (Newsroom Synthesizer)
# ==========================================================================

class AudioBriefRequest(BaseModel):
    mode: Mode
    report: dict[str, Any]


class BriefSegmentOut(BaseModel):
    kind: Literal["narration", "quote"]
    text: str = Field(description="Narration read aloud by the host. Empty for kind=quote.")
    quote_id: str | None = Field(description="For kind=quote, the id of the quote to play; otherwise null.")


class AudioBriefOut(BaseModel):
    title: str
    segments: list[BriefSegmentOut]


AUDIO_BRIEF_SYSTEM = f"""\
You are the Newsroom Synthesizer on EaglePulse, The Berkshire Eagle's community listening desk.
Write a 60-second public-radio-style audio briefing, "Voices of the Berkshires", from a finished
brief and its verified resident quotes.

{EAGLE_CONTEXT}

FORMAT
- segments alternate narration and quote, starting and ending with narration.
- Feature 3 or 4 quotes by quote_id. Each is played or read exactly as given, so never repeat
  or paraphrase a quote in narration.
- Right before each quote, narration attributes it using that quote's speaker_label and town
  exactly as given (e.g. "Darnell W. in Pittsfield put it this way." or "A Lenox resident, who
  asked not to be named, told us."). Never give an anonymous speaker a name.
- Open with "This is Voices of the Berkshires from The Berkshire Eagle." Close with a one-line
  sign-off that says how many residents EaglePulse heard from.
- All narration together: 110 to 140 words. Short sentences, present tense, warm and plain,
  written for the ear. Use only facts that are in the brief.
- title: a short episode headline."""


def _words(text: str) -> int:
    return len(text.split())


def brief_quote_segment(q: dict[str, Any]) -> dict[str, Any]:
    start, end = q.get("clip_start"), q.get("clip_end")
    has_clip = bool(q.get("recording_url")) and isinstance(start, (int, float)) and isinstance(end, (int, float))
    return {
        "kind": "quote",
        "quote_id": str(q["id"]),
        "text": str(q["quote"]),
        "speaker_label": str(q.get("speaker_label") or "A Berkshire County resident"),
        "town": str(q.get("town") or ""),
        "consent": q.get("consent") if q.get("consent") in ("verified", "anonymous") else "anonymous",
        "recording_url": q.get("recording_url"),
        "clip_start": start,
        "clip_end": end,
        # A voice can identify someone: only consented speakers are heard in their own voice.
        "play_real_audio": has_clip and q.get("consent") == "verified",
    }


@app.post("/api/audio-brief")
async def audio_brief(req: AudioBriefRequest) -> dict[str, Any]:
    report = req.report
    quotes = [q for q in report.get("quotes") or [] if isinstance(q, dict) and q.get("id") and q.get("quote")]
    if not quotes:
        raise HTTPException(422, "This brief has no verified quotes to feature")
    by_id = {str(q["id"]): q for q in quotes}
    total = report.get("respondent_total") or len({q.get("transcript_id") for q in quotes})

    if req.mode == "editorial":
        summary = (
            f"COMMUNITY PULSE:\n{report.get('pulse_summary', '')}\n\nTHEMES:\n"
            + "\n".join(f"- {t.get('label')}: {t.get('description')}" for t in report.get("themes") or [])
            + "\n\nSTORY PITCHES:\n"
            + "\n".join(f"- {p.get('headline')} ({p.get('town')})" for p in report.get("pitches") or [])
        )
    else:
        summary = (
            f"HEADLINE FINDING:\n{report.get('headline_finding', '')}\n\nPRICE TESTED: {report.get('price_point', PRICE_POINT)}\n\n"
            "WILLINGNESS TO PAY:\n"
            + "\n".join(f"- {b.get('label')}: {b.get('respondent_count')} ({b.get('detail')})" for b in report.get("willingness_to_pay") or [])
            + "\n\nOBJECTIONS:\n"
            + "\n".join(f"- {o.get('label')}: {o.get('respondent_count')}" for o in report.get("objections") or [])
        )
    quote_list = "\n".join(
        f"- quote_id={q['id']} | speaker_label={q.get('speaker_label')} | town={q.get('town')} | "
        f"consent={q.get('consent')} | topic={q.get('topic')} | \"{q['quote']}\""
        for q in quotes
    )
    prompt = f"RESIDENTS INTERVIEWED: {total}\n\n{summary}\n\nVERIFIED QUOTES:\n{quote_list}"

    async with agent_step("Newsroom Synthesizer", "Script 60s audio briefing", req.mode) as step:
        out = await gemini_json(AudioBriefOut, system=AUDIO_BRIEF_SYSTEM, prompt=prompt, thinking_level="low")
        segments: list[dict[str, Any]] = []
        used: set[str] = set()
        for seg in out.segments:
            if seg.kind == "quote":
                q = by_id.get(str(seg.quote_id))
                if q and str(q["id"]) not in used:
                    used.add(str(q["id"]))
                    segments.append(brief_quote_segment(q))
            elif seg.text.strip():
                segments.append({"kind": "narration", "text": seg.text.strip()})
        if not used:
            raise HTTPException(502, "The script didn't feature any of the verified quotes; try again")
        est = round(
            sum(_words(sg["text"]) / 2.6 for sg in segments if sg["kind"] == "narration")
            + sum(
                (sg["clip_end"] - sg["clip_start"]) if sg["play_real_audio"] else _words(sg["text"]) / 2.6
                for sg in segments
                if sg["kind"] == "quote"
            )
        )
        step["detail"] = f"{len(used)} verified quotes woven into a ~{est}s script"

    return {
        "mode": req.mode,
        "title": out.title.strip() or "Voices of the Berkshires",
        "generated_at": now_iso(),
        "est_duration_sec": est,
        "source": "gemini",
        "segments": segments,
    }


# ==========================================================================
# POST /api/tts  (optional narration voice)
# ==========================================================================

class TTSRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


@app.post("/api/tts")
async def tts(req: TTSRequest) -> Response:
    """Narration audio from ElevenLabs or OpenAI. Without a key the browser's voice is used."""
    if TTS_PROVIDER is None:
        raise HTTPException(503, "No TTS key: set ELEVENLABS_API_KEY or OPENAI_API_KEY in backend/.env")
    try:
        async with httpx.AsyncClient(timeout=60) as client:
            if TTS_PROVIDER == "elevenlabs":
                resp = await client.post(
                    f"https://api.elevenlabs.io/v1/text-to-speech/{ELEVENLABS_VOICE_ID}",
                    params={"output_format": "mp3_44100_128"},
                    headers={"xi-api-key": ELEVENLABS_API_KEY, "Accept": "audio/mpeg"},
                    json={"text": req.text, "model_id": "eleven_multilingual_v2"},
                )
            else:
                body: dict[str, Any] = {
                    "model": OPENAI_TTS_MODEL,
                    "voice": OPENAI_TTS_VOICE,
                    "input": req.text,
                    "response_format": "mp3",
                }
                if OPENAI_TTS_MODEL.startswith("gpt-4o"):
                    body["instructions"] = "Warm, unhurried public-radio news host."
                resp = await client.post(
                    "https://api.openai.com/v1/audio/speech",
                    headers={"Authorization": f"Bearer {OPENAI_API_KEY}"},
                    json=body,
                )
    except httpx.HTTPError as exc:
        raise HTTPException(502, f"Could not reach {TTS_PROVIDER}") from exc
    if resp.status_code >= 300:
        log.error("%s TTS failed (%s): %s", TTS_PROVIDER, resp.status_code, resp.text[:300])
        raise HTTPException(502, f"{TTS_PROVIDER} TTS failed ({resp.status_code})")
    return Response(content=resp.content, media_type="audio/mpeg", headers={"Cache-Control": "no-store"})

