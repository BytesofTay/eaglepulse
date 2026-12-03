import type { TranscriptRecord } from "./api";

const CONSENT_ASK = /quote you|anonym|anonimato|publique sus palabras|citarl[oe]/i;

/**
 * The resident's own words agreeing to be quoted by name. Uses the backend's
 * extracted evidence when present; otherwise the answer to the consent question.
 */
export function consentSnippet(t: TranscriptRecord | undefined): string | null {
  if (!t || t.consent !== "verified") return null;
  if (t.consent_evidence?.trim()) return t.consent_evidence.trim();
  const i = t.turns.findIndex((x) => x.speaker === "agent" && CONSENT_ASK.test(x.text));
  if (i < 0) return null;
  return t.turns.slice(i + 1).find((x) => x.speaker === "respondent")?.text.trim() || null;
}
