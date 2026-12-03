# EaglePulse

**An AI voice research desk for *The Berkshire Eagle*.** A lean newsroom covers all 32
cities and towns in Berkshire County. EaglePulse lets it hear from residents at scale:
60-second AI voice interviews by phone **or** a browser link, verified quotes with the
audio behind them, and a brief the desk can use the same morning.

- **Editorial mode:** community pulse, a Verified Quote Bank with play buttons, and
  three untapped story pitches.
- **Subscription Growth mode:** willingness to pay, pricing objections, and paywall and
  newsletter copy rewritten in readers' own words.

Next.js 15 · TypeScript · Tailwind v4 · FastAPI · Gemini 4 Hydrogen (`gemini-4-hydrogen`,
with `gemini-3.5-flash-lite` as an automatic fallback) · Vapi web and phone interviews.

## The 60-second interview

1. **AI disclosure**, then **one main question**.
2. **One follow-up** that asks *why* the resident feels that way (adapted to what they said).
3. **A quote-permission check:** "Would it be OK for The Berkshire Eagle to quote you by
   first name and town, or would you prefer to stay anonymous?" Anything but a plain yes or
   no ("it's OK", "I guess") gets one follow-up: "Just to confirm, is that a yes to quoting
   you by first name and town?"
4. **Name, then town, one question at a time:** "Before you go, what's your first name?"
   (only if they agreed to be quoted), then "And what town do you live in?" If the answer is
   cut off ("I live in…") or names only the county ("the Berkshires"), the interviewer asks
   once: "Sorry, which town in Berkshire County is that?" The Consent Extractor spells towns
   as one of the county's 32 (villages like Housatonic map to their town).
5. **Goodbye, then a clean finish:** the interviewer says "Thank you for talking with The
   Berkshire Eagle. Goodbye." ("Adiós" in Spanish). On the browser interview page, the page
   hangs up by itself once that line has finished playing and shows a thank-you screen.
   Vapi doesn't cut the line: a hang-up from Vapi's side reaches the browser as an error,
   which callers saw as "the connection dropped". Phone calls hang up on the goodbye
   (`endCallPhrases`). Plans saved before this step get it added when a call starts.

Every interview script tells residents they're talking to an AI, and gives 911 / 988
if someone is in danger or crisis.

## Multi-agent architecture

Five agents, each a separate model call or service step. Every step is timed and
logged, and the **Agent Pipeline Trace** drawer (Tabs 1 and 3) shows the live hand-offs
from `GET /api/trace`.

```
 Editor's research question
          │
          ▼
 ┌──────────────────┐   draft    ┌───────────────────────┐  final guide  ┌──────────────────────┐
 │ Survey Architect │ ─────────▶ │ Ethics & Bias Auditor │ ────────────▶ │ Voice Field Reporter │
 │ Gemini           │            │ Gemini                │  + consent Q  │ Vapi: phone + browser│
 └──────────────────┘            └───────────────────────┘               └──────────┬───────────┘
                                                                     end-of-call    │
                                                                     report         ▼
 ┌──────────────────────┐   tagged transcripts    ┌───────────────────┐
 │ Newsroom Synthesizer │ ◀────────────────────── │ Consent Extractor │
 │ Gemini               │                         │ Gemini            │
 └──────────────────────┘                         └───────────────────┘
   brief · quote bank · pitches / pricing · 60s audio briefing
```

| Agent | What it does | Where |
| --- | --- | --- |
| **Survey Architect** | Turns the editor's question into a persona, one main question and one "why" follow-up. | `POST /api/design` (`ARCHITECT_SYSTEM`, `DraftOut`) |
| **Ethics & Bias Auditor** | A second, independent Gemini call. Rewrites leading, loaded, double-barreled or presumptive wording, records each change, and the quote-permission check is appended. | `POST /api/design` (`AUDITOR_SYSTEM`, `AuditOut`) |
| **Voice Field Reporter** | Runs the interview through Vapi: outbound phone calls, or the browser page at `/interview/<slug>` (`@vapi-ai/web`). Receives Vapi's end-of-call report. | `POST /api/outreach/call`, `/api/interview/*`, `POST /api/webhook/vapi` |
| **Consent Extractor** | Tags town, sentiment and quote consent. A quote is "verified" only if the resident stated their first name **and** the transcript holds their yes; otherwise it is anonymous. | webhook → `extract_call_info` |
| **Newsroom Synthesizer** | Writes the editorial or growth brief and the 60-second audio briefing script. Every quote is checked word for word against a resident turn; invented, paraphrased or agent quotes are dropped. | `POST /api/synthesize`, `POST /api/audio-brief` |

**Gemini settings.** Every agent uses structured JSON output and Gemini's `thinking_level`
(`low` for the Architect, Consent Extractor and audio script; `medium` for the Auditor and
Synthesizer), and leaves temperature at the model's default. If `gemini-4-hydrogen` is
overloaded (429/503), unavailable (404) or takes longer than 35 seconds, the same request goes
to `GEMINI_FALLBACK_MODEL` (default `gemini-3.5-flash-lite`), and for the next 60 seconds
requests go straight there. `GET /api/health` shows both models.

## What's in the dashboard

**Tab 1 · Design & Launch.** Generate the 60-second guide and see every bias rewrite.
Edit the voice script, dial a list of opted-in numbers, or share the browser interview
link and QR code.

**`/interview/<slug>` · Browser interview.** A newspaper-branded voice studio with a live
waveform, a 60-second timer and live captions, in **English or Spanish** (toggle on the
page, or `?lang=es` on the link; Tab 1 can share the Spanish link and QR code). `/interview`
alone uses the latest plan. Without Vapi keys it runs a clearly labelled **Demo Simulation**.
Spanish calls keep the same script and consent rules, switch Vapi's transcriber to Deepgram
`nova-3` multilingual, and are tagged `language: es` so the Synthesizer quotes them in
Spanish, untranslated. The assistant's voice must speak Spanish (for example an ElevenLabs
multilingual voice).

**Tab 2 · Live Transcript Feed.** Each interview with recording, town, sentiment, consent
and the agent's adaptive follow-ups flagged. While the tab is open it refreshes from the
backend every 5 seconds and marks new interviews (demo data is never auto-refreshed).

**Tab 3 · Brief.**
- **Play 60s Newsroom Audio Briefing:** a "Voices of the Berkshires" script from
  the Synthesizer, narrated by an ElevenLabs or OpenAI voice if a key is set, otherwise
  the browser's voice. It highlights each line as it plays. Residents who agreed to be
  named are heard **in their own voice** from their recording. Anonymous quotes are read
  by the host, because a voice can identify someone.
- **Verified Quote Bank:** every named quote shows the resident's own "yes" from the
  quote-permission question, so editors can see the permission before publishing.
- **Berkshire County coverage map:** all 32 towns, sized by interviews and colored by
  sentiment. Click a town to filter the quote bank. Click a town nobody has been heard
  from to **Launch a Wave 2 Follow-Up**, which pre-fills a targeted research question in
  Tab 1.
- **Copy for Slack/CMS** (formatted HTML, Markdown as plain text) and **Download .md
  Brief**, with consent-respecting attribution and a "not a scientific poll" sample note.

## Quick start

```bash
# Frontend
npm install
npm run dev                      # http://localhost:3000

# Backend (separate terminal)
cd backend
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env             # then paste your real keys into backend/.env
uvicorn main:app --reload --port 8000
```

**Force Demo Data** (footer switch) makes every request use the built-in demo data, even
when the backend is up, so a live failure can't break a presentation. No real calls are
placed while it's on, and `/interview` runs its simulation on that browser.

Without any keys everything still runs. Gemini and Vapi routes return 503, and the
dashboard falls back to Berkshire County demo data, labelled **Demo Mode**. Open
`/?demo=1&mode=growth&tab=brief` (`mode`: editorial|growth, `tab`: design|transcripts|brief)
or click **Load Demo Data** for an instant walkthrough.

### Keys (`backend/.env`)

| Key | Needed for |
| --- | --- |
| `GEMINI_API_KEY` | All five agents' model calls |
| `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL` | Optional. Defaults: `gemini-4-hydrogen`, then `gemini-3.5-flash-lite` (`off` disables the fallback) |
| `VAPI_API_KEY`, `VAPI_ASSISTANT_ID` | Interviews. The private key never leaves the server. |
| `VAPI_PHONE_NUMBER_ID` | Outbound phone calls |
| `VAPI_PUBLIC_KEY` | Browser interviews (public by design) |
| `PUBLIC_BASE_URL`, `VAPI_WEBHOOK_SECRET` | Receiving end-of-call reports: the public tunnel address (see below), and an optional secret that Vapi must send |
| `ELEVENLABS_API_KEY` or `OPENAI_API_KEY` | Optional narration voice for the audio briefing |

**Vapi assistant setup.** Make the assistant's system prompt exactly
`{{eaglepulse_system_prompt}}`; each campaign injects its generated script there. If you
set `VAPI_WEBHOOK_SECRET`, browser calls can't carry it, so also set the assistant's Server
URL in the Vapi dashboard to `$PUBLIC_BASE_URL/api/webhook/vapi?token=<secret>`.

**Frontend env (optional, `.env.local`).** `NEXT_PUBLIC_API_URL` (default
`http://localhost:8000`). `NEXT_PUBLIC_INTERVIEW_BASE_URL` is the public URL for
shareable interview links. `NEXT_PUBLIC_VAPI_PUBLIC_KEY` / `NEXT_PUBLIC_VAPI_ASSISTANT_ID`
are a frontend-only fallback for the browser interview.

**Interviews on residents' own phones (one tunnel).** Set `NEXT_PUBLIC_API_URL=/` in
`.env.local`: the browser then calls this site's own `/api/*`, which `next.config.ts`
forwards to the backend (`BACKEND_URL`, default `http://localhost:8000`). Run
`npm run build && npm start`, then expose only port 3000, for example `ngrok http 3000`
(a free static ngrok domain keeps the same address, but phones see ngrok's warning page
once and tap "Visit Site") or `cloudflared tunnel --url http://localhost:3000`. Set
`PUBLIC_BASE_URL` in `backend/.env` to that tunnel's address so Vapi's webhook comes back
through it (restart the API). For Tab 1's link and QR code, either open the dashboard at the
tunnel address or set `NEXT_PUBLIC_INTERVIEW_BASE_URL` to it and rebuild. The browser only
calls its own origin, so `CORS_ORIGINS` doesn't need the tunnel address. Share only
`/interview` (or `/interview?lang=es`): the dashboard itself has no login.

> **Before calling real people:** calls cost money per minute. Under the FCC's 2024 ruling,
> AI-generated voices count as "artificial" under the TCPA, so only dial numbers that have
> given prior express consent. The browser link and QR code need no dialing at all.
> `.env` files and `transcripts.json` are git-ignored; keep them that way.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Which services are configured |
| POST | `/api/design` | Survey Architect → Ethics & Bias Auditor → `SurveyPlan` |
| POST | `/api/outreach/call` | Dial up to 25 numbers via Vapi |
| GET | `/api/interview/{slug}?lang=en\|es` | Config for the browser interview page (public key only) |
| POST | `/api/interview/{slug}/calls` | Browser page registers its Vapi call id |
| POST | `/api/webhook/vapi` | End-of-call report → Consent Extractor → saved transcript |
| GET / POST | `/api/transcripts` | Saved interviews (then seed demo calls) / manual ingest |
| GET | `/api/recordings/{id}` | Streams a recording to the browser |
| POST | `/api/synthesize` | Newsroom Synthesizer → `EditorialReport` or `GrowthReport` |
| POST | `/api/audio-brief` | Newsroom Synthesizer → 60-second briefing script |
| POST | `/api/tts` | Narration audio (ElevenLabs or OpenAI); 503 without a key |
| GET | `/api/trace?mode=&limit=` | Timed agent steps, newest first |

All frontend calls live in `src/lib/api.ts`. Each one falls back to mock data in
`src/lib/mockData.ts` when the backend is unreachable, and reports its `source` so the
UI never passes demo data off as live.

## Layout

```
src/app/page.tsx              three-tab dashboard
src/app/interview/            browser voice interview (/interview, /interview/[slug])
src/components/               DesignTab, TranscriptTab, BriefTab, AgentTrace,
                              CoverageMap, AudioBriefing, InterviewRoom, Waveform
src/lib/                      api client, mock data, Berkshire towns, exports, demo trace
backend/main.py               FastAPI app and all five agents
backend/seed_data.json        demo interviews (never modified)
backend/transcripts.json      real interviews, plans and the agent trace (git-ignored)
```
