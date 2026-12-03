/**
 * EaglePulse API client.
 *
 * Every call tries the real backend first (NEXT_PUBLIC_API_URL, default
 * http://localhost:8000). If it is unreachable, times out, or returns a
 * non-2xx response, the call falls back to realistic Berkshire County mock
 * data so the UI stays fully interactive. Each result reports its `source`
 * so the UI can show "Demo Mode (Mock Backend)" honestly.
 */

import {
  mockOutreach,
  mockPlan,
  mockReport,
  mockTranscripts,
} from "./mockData";

export const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export const INTERVIEW_BASE_URL =
  process.env.NEXT_PUBLIC_INTERVIEW_BASE_URL || "https://eaglepulse.local";

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type Mode = "editorial" | "growth";
export type DataSource = "live" | "mock";

export interface ApiResult<T> {
  data: T;
  source: DataSource;
  error?: string;
}

export interface InterviewQuestion {
  id: string;
  text: string;
  /** What the question is meant to surface (shown to editors, not callers). */
  intent: string;
  /** Present when the bias check rewrote a leading question. */
  original_text?: string;
}

export interface BiasCheck {
  status: "passed" | "flagged";
  summary: string;
  changes: string[];
}

export interface SurveyPlan {
  id: string;
  mode: Mode;
  research_question: string;
  target_persona: {
    label: string;
    description: string;
    criteria: string[];
  };
  questions: InterviewQuestion[];
  bias_check: BiasCheck;
  system_prompt: string;
  share_slug: string;
  est_call_length_sec: number;
}

export interface TranscriptTurn {
  speaker: "agent" | "respondent";
  text: string;
  /** Offset into the recording, in seconds. */
  t: number;
  adaptive_probe?: boolean;
  /** Why the agent chose to probe (shown on hover/badge). */
  probe_reason?: string;
}

export type Sentiment = "positive" | "neutral" | "mixed" | "negative";
export type Consent = "verified" | "anonymous";

export interface TranscriptRecord {
  id: string;
  mode: Mode;
  first_name: string;
  last_initial: string;
  town: string;
  duration_sec: number;
  sentiment: Sentiment;
  consent: Consent;
  channel: "phone" | "web";
  recording_url: string | null;
  started_at: string;
  turns: TranscriptTurn[];
}

export interface QuoteClip {
  id: string;
  transcript_id: string;
  quote: string;
  topic: string;
  town: string;
  consent: Consent;
  /** Attribution already respecting consent, e.g. "Martha R." or "A Lenox resident". */
  speaker_label: string;
  clip_start: number;
  clip_end: number;
  recording_url: string | null;
}

export interface Theme {
  label: string;
  description: string;
  respondent_count: number;
}

export interface StoryPitch {
  headline: string;
  dek: string;
  why_now: string;
  beat: string;
  town: string;
  evidence: string[];
}

export interface EditorialReport {
  mode: "editorial";
  generated_at: string;
  respondent_total: number;
  pulse_summary: string;
  themes: Theme[];
  quotes: QuoteClip[];
  pitches: StoryPitch[];
}

export interface PriceBucket {
  label: string;
  detail: string;
  respondent_count: number;
}

export interface Objection {
  label: string;
  respondent_count: number;
}

export interface CopyRewrite {
  placement: string;
  current: string;
  rewritten: string;
  /** Respondent phrases the rewrite borrows from. */
  sourced_phrases: string[];
}

export interface GrowthReport {
  mode: "growth";
  generated_at: string;
  respondent_total: number;
  headline_finding: string;
  price_point: string;
  willingness_to_pay: PriceBucket[];
  objections: Objection[];
  quotes: QuoteClip[];
  copy: CopyRewrite[];
  copy_caveat: string;
}

export type SynthesisReport = EditorialReport | GrowthReport;

export interface OutreachCall {
  phone: string;
  call_id: string;
  status: "queued" | "dialing" | "failed";
}

export interface OutreachResponse {
  campaign_id: string;
  calls: OutreachCall[];
}

/* ------------------------------------------------------------------ */
/* Transport                                                           */
/* ------------------------------------------------------------------ */

/** Default for quick reads (health, transcripts). Gemini/Vapi calls pass longer timeouts. */
const TIMEOUT_MS = 2500;
const DESIGN_TIMEOUT_MS = 45_000; // Gemini plan + bias check
const OUTREACH_TIMEOUT_MS = 60_000; // Vapi dials; must not fall back to mock while real calls go out
const SYNTHESIZE_TIMEOUT_MS = 120_000; // Gemini reads every transcript

async function request<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...init.headers },
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      const detail = typeof body?.detail === "string" ? `: ${body.detail}` : "";
      throw new Error(`${res.status} ${res.statusText}${detail}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

/** Try the backend; on any failure return the mock with source "mock". */
async function withFallback<T>(
  live: () => Promise<T>,
  mock: () => T,
  minDelayMs = 0,
): Promise<ApiResult<T>> {
  const started = Date.now();
  let result: ApiResult<T>;
  try {
    result = { data: await live(), source: "live" };
  } catch (err) {
    console.warn("[EaglePulse] live API failed, using demo data:", err);
    result = {
      data: mock(),
      source: "mock",
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const remaining = minDelayMs - (Date.now() - started);
  if (remaining > 0) await new Promise((r) => setTimeout(r, remaining));
  return result;
}

/* ------------------------------------------------------------------ */
/* Endpoints                                                           */
/* ------------------------------------------------------------------ */

export async function checkHealth(): Promise<DataSource> {
  try {
    await request<unknown>("/api/health");
    return "live";
  } catch {
    return "mock";
  }
}

/** POST /api/design */
export function designSurvey(
  research_question: string,
  mode: Mode,
): Promise<ApiResult<SurveyPlan>> {
  return withFallback(
    () =>
      request<SurveyPlan>("/api/design", {
        method: "POST",
        body: JSON.stringify({ research_question, mode }),
      }, DESIGN_TIMEOUT_MS),
    () => mockPlan(mode, research_question),
    1000,
  );
}

/** POST /api/outreach/call */
export function triggerOutboundCalls(
  phone_numbers: string[],
  plan: SurveyPlan,
): Promise<ApiResult<OutreachResponse>> {
  return withFallback(
    () =>
      request<OutreachResponse>("/api/outreach/call", {
        method: "POST",
        body: JSON.stringify({
          phone_numbers,
          plan_id: plan.id,
          mode: plan.mode,
          system_prompt: plan.system_prompt,
        }),
      }, OUTREACH_TIMEOUT_MS),
    () => mockOutreach(phone_numbers),
    800,
  );
}

/** GET /api/transcripts?mode= */
export function fetchTranscripts(
  mode: Mode,
): Promise<ApiResult<TranscriptRecord[]>> {
  return withFallback(
    () => request<TranscriptRecord[]>(`/api/transcripts?mode=${mode}`),
    () => mockTranscripts(mode),
    600,
  );
}

/** POST /api/synthesize */
export function synthesize(
  mode: Mode,
  transcript_ids: string[],
): Promise<ApiResult<SynthesisReport>> {
  return withFallback(
    () =>
      request<SynthesisReport>("/api/synthesize", {
        method: "POST",
        body: JSON.stringify({ mode, transcript_ids }),
      }, SYNTHESIZE_TIMEOUT_MS),
    () => mockReport(mode),
    1400,
  );
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

export function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return m > 0 ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

export function formatTimestamp(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function interviewLink(slug: string): string {
  return `${INTERVIEW_BASE_URL.replace(/\/$/, "")}/interview/${slug}`;
}
