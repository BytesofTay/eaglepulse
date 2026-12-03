/**
 * Demo replay of the agent pipeline, built from whatever is on screen, for
 * when the backend has no live trace (demo mode, or nothing run yet).
 */

import type {
  AgentName,
  Mode,
  SurveyPlan,
  SynthesisReport,
  TraceEvent,
  TranscriptRecord,
} from "./api";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function mockTrace(
  mode: Mode,
  {
    plan,
    transcripts,
    report,
  }: { plan: SurveyPlan | null; transcripts: TranscriptRecord[]; report: SynthesisReport | null },
  anchorMs: number,
): TraceEvent[] {
  const steps: Omit<TraceEvent, "id" | "mode" | "started_at">[] = [];
  const gaps: number[] = [];
  const push = (
    agent: AgentName,
    action: string,
    detail: string,
    duration_ms: number,
    ref: string | null = null,
    gapBefore = 400,
  ) => {
    steps.push({ agent, action, detail, duration_ms, ref, status: "ok" });
    gaps.push(gapBefore);
  };

  if (plan) {
    push("Survey Architect", "Draft 60-second interview guide", `Drafted a 2-question guide for ${plan.target_persona.label}`, 3820);
    const rewrites = plan.questions.filter((q) => q.original_text && q.original_text !== q.text).length;
    push(
      "Ethics & Bias Auditor",
      "Audit questions for bias",
      `${cap(plan.bias_check.status)}: ${rewrites} question(s) rewritten, quote-permission check added`,
      4510,
    );
  }

  const phone = transcripts.filter((t) => t.channel === "phone");
  if (phone.length) {
    push("Voice Field Reporter", "Dispatch phone interviews via Vapi", `${phone.length} call(s) queued, 0 failed`, 1240, "cmp_demo", 45_000);
  }
  for (const t of transcripts) {
    if (t.channel === "web") {
      push("Voice Field Reporter", "Start browser interview", "Resident opened the browser interview link", 18, t.id, 30_000);
    }
    push(
      "Voice Field Reporter",
      "Receive end-of-call report",
      `${cap(t.channel)} interview: ${t.turns.length} turns, ${Math.round(t.duration_sec)}s, ended by customer-ended-call`,
      14,
      t.id,
      t.channel === "web" ? t.duration_sec * 1000 : 95_000,
    );
    push(
      "Consent Extractor",
      "Tag town, sentiment and quote consent",
      `${t.town} · ${t.sentiment} · ${t.consent === "verified" ? "quote consent verified" : "anonymous"}`,
      2140,
      t.id,
    );
  }

  if (report) {
    push(
      "Newsroom Synthesizer",
      report.mode === "editorial" ? "Write editorial brief" : "Write growth brief",
      report.mode === "editorial"
        ? `${report.respondent_total} interviews -> ${report.themes.length} themes, ${report.quotes.length} verbatim-checked quotes (0 dropped), ${report.pitches.length} pitches`
        : `${report.respondent_total} interviews -> ${report.objections.length} objections, ${report.quotes.length} verbatim-checked quotes, ${report.copy.length} copy rewrites`,
      9870,
      null,
      60_000,
    );
  }

  // Lay the steps out in time so the last one finished just before `anchorMs`.
  const total = steps.reduce((s, st, i) => s + gaps[i] + st.duration_ms, 0);
  let t = anchorMs - total - 20_000;
  const events = steps.map((st, i) => {
    t += gaps[i];
    const ev: TraceEvent = { ...st, id: `demo_${i}`, mode, started_at: new Date(t).toISOString() };
    t += st.duration_ms;
    return ev;
  });
  return events.reverse();
}
