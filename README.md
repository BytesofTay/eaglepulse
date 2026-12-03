# EaglePulse

Autonomous Voice AI community-listening and market-research desk for *The Berkshire Eagle*.
Next.js 15 (App Router) · TypeScript · Tailwind CSS v4 · lucide-react.

```bash
npm install
npm run dev        # http://localhost:3000
```

**Demo shortcuts:** click **Load Demo Data** in the header, or open
`/?demo=1&mode=growth&tab=brief` (`mode`: editorial|growth, `tab`: design|transcripts|brief).

## Backend contract

Set `NEXT_PUBLIC_API_URL` (default `http://localhost:8000`). See `.env.example`.
All calls live in `src/lib/api.ts`; each one falls back to Berkshire County mock data
(`src/lib/mockData.ts`) when the backend is unreachable (2.5s timeout) and the footer
shows **Demo Mode (Mock Backend)**.

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| GET | `/api/health` | – | any 2xx |
| POST | `/api/design` | `{ research_question, mode }` | `SurveyPlan` |
| POST | `/api/outreach/call` | `{ phone_numbers, plan_id, mode, system_prompt }` | `OutreachResponse` |
| GET | `/api/transcripts?mode=` | – | `TranscriptRecord[]` |
| POST | `/api/synthesize` | `{ mode, transcript_ids }` | `SynthesisReport` (`EditorialReport \| GrowthReport`, keyed by `mode`) |

Audio: when `recording_url` is set, transcripts use a native `<audio controls>` player
(click a turn timestamp to seek) and quote cards play exactly `[clip_start, clip_end]`.
Without a recording, the UI shows a labelled preview timeline and reads quotes with
browser speech synthesis ("Synth preview").
