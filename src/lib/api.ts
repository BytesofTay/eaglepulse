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
import { templateAudioBrief } from "./audioBrief";

/**
 * Backend base URL. "/" means this site itself: requests go to /api/* and the
 * rewrite in next.config.ts forwards them to the backend (one public tunnel).
 */
export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/+$/, "");

/** Public URL respondents use for /interview links. Empty = wherever the dashboard is served. */
export const INTERVIEW_BASE_URL = process.env.NEXT_PUBLIC_INTERVIEW_BASE_URL || "";

/* ------------------------------------------------------------------ */
/* Force Demo Data                                                     */
/* ------------------------------------------------------------------ */

/**
 * Presenter switch (footer): every API call short-circuits to the built-in demo
 * data, so a live failure can't break a demo and no real calls are placed.
 * Remembered per browser; also makes /interview run its simulation.
 */
const FORCE_DEMO_KEY = "eaglepulse:force-demo";
let demoForced = false;
const demoListeners = new Set<() => void>();
if (typeof window !== "undefined") {
  try {
    demoForced = window.localStorage.getItem(FORCE_DEMO_KEY) === "1";
  } catch {
    /* storage blocked: default off */
  }
}

export const isDemoForced = () => demoForced;

export function setDemoForced(on: boolean) {
  demoForced = on;
  try {
    if (on) window.localStorage.setItem(FORCE_DEMO_KEY, "1");
    else window.localStorage.removeItem(FORCE_DEMO_KEY);
  } catch {
    /* storage blocked: applies to this tab only */
  }
  demoListeners.forEach((l) => l());
}

export function subscribeDemoForced(listener: () => void) {
  demoListeners.add(listener);
  return () => {
    demoListeners.delete(listener);
  };
}

class DemoForcedError extends Error {
  constructor() {
    super("Force Demo Data is on");
  }
}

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
export type Language = "en" | "es";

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
  /** Interview language; missing on older records means English. */
  language?: Language;
  /** The resident's own words agreeing to be quoted by name (verified records only). */
  consent_evidence?: string | null;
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
  /** The resident's own words agreeing to be quoted by name (verified quotes only). */
  consent_evidence?: string | null;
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

/* Multi-agent pipeline ------------------------------------------------ */

export const AGENTS = [
  "Survey Architect",
  "Ethics & Bias Auditor",
  "Voice Field Reporter",
  "Consent Extractor",
  "Newsroom Synthesizer",
] as const;
export type AgentName = (typeof AGENTS)[number];

/** One timed step by one agent (GET /api/trace). */
export interface TraceEvent {
  id: string;
  agent: AgentName;
  action: string;
  status: "ok" | "error" | "skipped";
  detail: string;
  mode: Mode | null;
  /** Call id or campaign id the step worked on. */
  ref: string | null;
  started_at: string;
  duration_ms: number;
}

/* 60-second audio briefing --------------------------------------------- */

export interface BriefNarration {
  kind: "narration";
  text: string;
}

export interface BriefQuote {
  kind: "quote";
  quote_id: string;
  text: string;
  speaker_label: string;
  town: string;
  consent: Consent;
  recording_url: string | null;
  clip_start: number | null;
  clip_end: number | null;
  /** True only for consent-verified quotes with a recording: a voice can identify someone. */
  play_real_audio: boolean;
}

export type BriefSegment = BriefNarration | BriefQuote;

export interface AudioBrief {
  mode: Mode;
  title: string;
  generated_at: string;
  est_duration_sec: number;
  /** "gemini" = written by the Newsroom Synthesizer; "template" = built locally from the brief. */
  source: "gemini" | "template";
  segments: BriefSegment[];
}

export interface HealthInfo {
  gemini: boolean;
  vapi: boolean;
  vapi_web: boolean;
  tts: "elevenlabs" | "openai" | null;
}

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
const AUDIO_BRIEF_TIMEOUT_MS = 45_000; // Gemini scripts the briefing
const TTS_TIMEOUT_MS = 30_000;

async function request<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = TIMEOUT_MS,
): Promise<T> {
  if (demoForced) throw new DemoForcedError();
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
    if (!(err instanceof DemoForcedError)) console.warn("[EaglePulse] live API failed, using demo data:", err);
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

/** GET /api/transcripts for auto-refresh: live data only, null on any failure (never mock). */
export async function fetchTranscriptsLive(mode: Mode): Promise<TranscriptRecord[] | null> {
  try {
    return await request<TranscriptRecord[]>(`/api/transcripts?mode=${mode}`);
  } catch {
    return null;
  }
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

/** GET /api/health, or null when the backend is unreachable. */
export async function fetchHealth(): Promise<HealthInfo | null> {
  try {
    return await request<HealthInfo>("/api/health");
  } catch {
    return null;
  }
}

/** GET /api/trace?mode=, newest first. Null when the backend is unreachable. */
export async function fetchTrace(mode: Mode): Promise<TraceEvent[] | null> {
  try {
    return await request<TraceEvent[]>(`/api/trace?mode=${mode}&limit=80`);
  } catch {
    return null;
  }
}

/** POST /api/audio-brief; falls back to a script built locally from the brief. */
export function generateAudioBrief(
  mode: Mode,
  report: SynthesisReport,
): Promise<ApiResult<AudioBrief>> {
  return withFallback(
    () =>
      request<AudioBrief>("/api/audio-brief", {
        method: "POST",
        body: JSON.stringify({ mode, report }),
      }, AUDIO_BRIEF_TIMEOUT_MS),
    () => templateAudioBrief(report),
    600,
  );
}

/** POST /api/tts: narration audio when the backend has an ElevenLabs or OpenAI key. */
export async function fetchSpeech(text: string): Promise<Blob | null> {
  if (demoForced) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TTS_TIMEOUT_MS);
  try {
    const res = await fetch(`${API_URL}/api/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal: controller.signal,
    });
    return res.ok ? await res.blob() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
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

/** Link to the browser voice interview page for a plan (src/app/interview/[slug]). */
export function interviewLink(slug: string, origin = "http://localhost:3000"): string {
  const base = INTERVIEW_BASE_URL || origin;
  return `${base.replace(/\/$/, "")}/interview/${encodeURIComponent(slug)}`;
}
