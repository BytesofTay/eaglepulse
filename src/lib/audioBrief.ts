/**
 * Local "Voices of the Berkshires" script, used when the backend can't reach
 * Gemini (demo mode, no key). Same shape as POST /api/audio-brief.
 */

import type { AudioBrief, BriefQuote, BriefSegment, QuoteClip, SynthesisReport } from "./api";

const WORDS_PER_SEC = 2.6;

export const shortTown = (town: string) =>
  town.replace(/,\s*(MA|Mass\.?|Massachusetts)$/i, "").trim();

export function quoteSegment(q: QuoteClip): BriefQuote {
  const hasClip =
    !!q.recording_url && Number.isFinite(q.clip_start) && Number.isFinite(q.clip_end) && q.clip_end > q.clip_start;
  return {
    kind: "quote",
    quote_id: q.id,
    text: q.quote,
    speaker_label: q.speaker_label,
    town: q.town,
    consent: q.consent,
    recording_url: q.recording_url,
    clip_start: q.clip_start,
    clip_end: q.clip_end,
    // A voice can identify someone: only consented speakers are heard in their own voice.
    play_real_audio: hasClip && q.consent === "verified",
  };
}

export function segmentSeconds(seg: BriefSegment): number {
  if (seg.kind === "quote" && seg.play_real_audio && seg.clip_start != null && seg.clip_end != null) {
    return Math.max(1, seg.clip_end - seg.clip_start);
  }
  return Math.max(1, seg.text.split(/\s+/).filter(Boolean).length / WORDS_PER_SEC);
}

/** Up to `n` quotes: real clips first, then one per town where possible. */
function pickQuotes(quotes: QuoteClip[], n: number): QuoteClip[] {
  const ranked = [...quotes].sort(
    (a, b) => Number(!!b.recording_url && b.consent === "verified") - Number(!!a.recording_url && a.consent === "verified"),
  );
  const picked: QuoteClip[] = [];
  const towns = new Set<string>();
  for (const q of ranked) {
    if (picked.length < n && !towns.has(q.town)) {
      picked.push(q);
      towns.add(q.town);
    }
  }
  for (const q of ranked) if (picked.length < n && !picked.includes(q)) picked.push(q);
  return picked;
}

function firstSentences(text: string, n: number): string {
  const parts = text.match(/[^.!?]+[.!?]+/g) ?? [text];
  return parts.slice(0, n).join(" ").trim();
}

function attribution(q: QuoteClip, i: number): string {
  if (q.consent === "verified") {
    const who = `${q.speaker_label} in ${shortTown(q.town)}`;
    return [`${who} put it this way.`, `${who} told us.`, `Here's ${who}.`][i % 3];
  }
  const who = q.speaker_label.replace(/^A /, "a ");
  return [
    `${q.speaker_label}, who asked not to be named, put it this way.`,
    `And ${who}, speaking anonymously, told us.`,
    `As ${who} told us, on condition of anonymity:`,
  ][i % 3];
}

export function templateAudioBrief(report: SynthesisReport): AudioBrief {
  const n = report.respondent_total;
  const lead =
    report.mode === "editorial" ? firstSentences(report.pulse_summary, 2) : report.headline_finding;
  const segments: BriefSegment[] = [
    { kind: "narration", text: `This is Voices of the Berkshires from The Berkshire Eagle. ${lead}` },
  ];
  pickQuotes(report.quotes, 3).forEach((q, i) => {
    segments.push({ kind: "narration", text: attribution(q, i) });
    segments.push(quoteSegment(q));
  });
  segments.push({
    kind: "narration",
    text: `That's ${n} Berkshire County ${n === 1 ? "resident" : "residents"}, in their own words. Not a poll, just your neighbors. This has been Voices of the Berkshires.`,
  });
  return {
    mode: report.mode,
    title: report.mode === "editorial" ? "What the Berkshires are talking about" : "What readers told us about paying for local news",
    generated_at: new Date().toISOString(),
    est_duration_sec: Math.round(segments.reduce((s, seg) => s + segmentSeconds(seg), 0)),
    source: "template",
    segments,
  };
}
