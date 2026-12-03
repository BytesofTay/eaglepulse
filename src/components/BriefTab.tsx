"use client";

import { useState, type ReactNode } from "react";
import {
  ArrowRight,
  BarChart3,
  Check,
  CircleAlert,
  ClipboardCopy,
  Download,
  Lightbulb,
  MapPin,
  Megaphone,
  Newspaper,
  PenLine,
  Quote,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type {
  AudioBrief,
  EditorialReport,
  GrowthReport,
  Mode,
  QuoteClip,
  SynthesisReport,
  TranscriptRecord,
} from "@/lib/api";
import { matchTown } from "@/lib/berkshire";
import { briefFilename, briefHtml, briefMarkdown } from "@/lib/briefExport";
import { consentSnippet } from "@/lib/consent";
import { ClipButton } from "./AudioPlayers";
import { AudioBriefing } from "./AudioBriefing";
import { CoverageMap, useCoverage } from "./CoverageMap";
import { AmberBadge, Button, Card, ConsentBadge, EmptyState, Kicker, SectionHeading } from "./ui";

/** Research question for a follow-up wave aimed at a town the first wave missed. */
function wave2Question(report: SynthesisReport, town: string): string {
  if (report.mode === "editorial") {
    const themes = report.themes.slice(0, 2).map((t) => `“${t.label}”`);
    return (
      `Wave 2 · ${town}: What's on the minds of ${town} residents right now? ` +
      (themes.length
        ? `Wave 1 (${report.respondent_total} residents elsewhere in the county) centered on ${themes.join(" and ")}. ` +
          `Find out whether ${town} shares those concerns or is focused on something else.`
        : "")
    );
  }
  const top = [...report.objections].sort((a, b) => b.respondent_count - a.respondent_count)[0];
  return (
    `Wave 2 · ${town}: What would make ${town} readers pay ${report.price_point} for The Berkshire Eagle's digital ` +
    `subscription, and what holds them back?` +
    (top ? ` Wave 1's most common hesitation was "${top.label.toLowerCase()}".` : "")
  );
}

async function copyRich(html: string, text: string) {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([text], { type: "text/plain" }),
        }),
      ]);
      return;
    } catch {
      /* fall through to plain text */
    }
  }
  await navigator.clipboard.writeText(text);
}

export function BriefTab({
  mode,
  report,
  transcripts,
  synthesizing,
  onSynthesize,
  onLaunchWave2,
  onActivity,
}: {
  mode: Mode;
  report: SynthesisReport | null;
  transcripts: TranscriptRecord[];
  synthesizing: boolean;
  onSynthesize: () => void;
  onLaunchWave2: (town: string, question: string) => void;
  onActivity: () => void;
}) {
  const transcriptCount = transcripts.length;
  const reportKey = report ? `${report.mode}:${report.generated_at}` : "";
  const [audio, setAudio] = useState<{ key: string; brief: AudioBrief } | null>(null);
  const audioBrief = audio?.key === reportKey ? audio.brief : null;
  const [town, setTown] = useState<{ key: string; name: string | null }>({ key: "", name: null });
  const selectedTown = town.key === reportKey ? town.name : null;
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  const copyBrief = async () => {
    if (!report) return;
    try {
      await copyRich(briefHtml(report, audioBrief), briefMarkdown(report, audioBrief));
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
    setTimeout(() => setCopyState("idle"), 2200);
  };

  const downloadBrief = () => {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([briefMarkdown(report, audioBrief)], { type: "text/markdown" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = briefFilename(report);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const quoteBank = report && (
    <QuoteBank
      mode={mode}
      quotes={report.quotes}
      transcripts={transcripts}
      selected={selectedTown}
      onSelect={(name) => setTown({ key: reportKey, name })}
      onLaunchWave2={(t) => onLaunchWave2(t, wave2Question(report, t))}
    />
  );

  return (
    <div className="space-y-8">
      <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <Kicker>{mode === "editorial" ? "Newsroom brief" : "Growth brief"}</Kicker>
          <p className="mt-1 font-serif text-lg font-semibold">
            {transcriptCount > 0
              ? `Synthesize ${transcriptCount} interview${transcriptCount === 1 ? "" : "s"} into ${
                  mode === "editorial" ? "themes, verified quotes, and story pitches" : "pricing signals, objections, and paywall copy"
                }.`
              : "Fetch transcripts first. The brief is built only from what respondents actually said."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {report && (
            <>
              <Button
                variant="secondary"
                onClick={() => void copyBrief()}
                icon={copyState === "copied" ? <Check className="size-4 text-accent" /> : <ClipboardCopy className="size-4" />}
                title="Copies formatted text for Slack, Google Docs or your CMS (Markdown as plain text)"
              >
                {copyState === "copied" ? "Copied" : copyState === "failed" ? "Copy blocked" : "Copy for Slack/CMS"}
              </Button>
              <Button variant="secondary" onClick={downloadBrief} icon={<Download className="size-4" />}>
                Download .md Brief
              </Button>
            </>
          )}
          <Button
            onClick={onSynthesize}
            loading={synthesizing}
            disabled={transcriptCount === 0}
            icon={<Sparkles className="size-4" />}
          >
            {synthesizing ? "Synthesizing…" : report ? "Re-synthesize" : "Synthesize Insights from Transcripts"}
          </Button>
        </div>
      </Card>

      {report && (
        <AudioBriefing
          key={reportKey}
          mode={mode}
          report={report}
          brief={audioBrief}
          onBrief={(b) => setAudio({ key: reportKey, brief: b })}
          onActivity={onActivity}
        />
      )}

      {!report ? (
        <EmptyState
          icon={<Newspaper className="size-7" />}
          title="No brief yet"
          body={
            mode === "editorial"
              ? "You'll get a publishable community pulse, an audio-backed quote bank, and three untapped story pitches."
              : "You'll get willingness-to-pay bands, the objections readers voiced, and paywall copy rewritten in their words."
          }
        />
      ) : report.mode === "editorial" ? (
        <EditorialBrief report={report} quoteBank={quoteBank} />
      ) : (
        <GrowthBrief report={report} quoteBank={quoteBank} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Editorial                                                           */
/* ------------------------------------------------------------------ */

function EditorialBrief({ report, quoteBank }: { report: EditorialReport; quoteBank: ReactNode }) {
  const date = new Date(report.generated_at).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });

  return (
    <div className="animate-fade-up space-y-12">
      {/* 1. Community Pulse */}
      <section>
        <div className="rule-double pt-3 text-center">
          <Kicker>{date} · Built from {report.respondent_total} voice interviews</Kicker>
          <h2 className="mt-2 font-serif text-4xl font-extrabold tracking-tight sm:text-5xl">
            The Community Pulse
          </h2>
        </div>
        <div className="mt-6 grid gap-8 border-t border-ink pt-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div>
            <AmberBadge icon={<PenLine className="size-3.5" />}>
              Newsletter-ready · {report.pulse_summary.split(/\s+/).length} words
            </AmberBadge>
            <p className="mt-4 font-serif text-[19px] leading-[1.7] first-letter:float-left first-letter:mr-2 first-letter:font-serif first-letter:text-6xl first-letter:font-bold first-letter:leading-[0.85] first-letter:text-accent">
              {report.pulse_summary}
            </p>
          </div>
          <aside>
            <Kicker className="mb-3">Top recurring themes</Kicker>
            <ol className="space-y-4">
              {report.themes.map((t, i) => (
                <li key={t.label} className="border-b border-rule pb-4 last:border-0">
                  <div className="flex items-baseline gap-3">
                    <span className="font-serif text-2xl font-bold text-accent">{i + 1}</span>
                    <div className="flex-1">
                      <p className="font-serif text-base font-bold leading-snug">{t.label}</p>
                      <p className="mt-1 text-xs text-muted">{t.description}</p>
                      <div className="mt-2 flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink/10">
                          <div
                            className="h-full rounded-full bg-accent"
                            style={{ width: `${(t.respondent_count / report.respondent_total) * 100}%` }}
                          />
                        </div>
                        <span className="text-xs font-medium tabular-nums">
                          {t.respondent_count} of {report.respondent_total}
                        </span>
                      </div>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </aside>
        </div>
      </section>

      {/* 2. Quote Bank */}
      <section>
        <SectionHeading
          kicker="Audio-backed"
          title="Verified Quote Bank"
          aside={<p className="text-xs text-muted">Attribution follows each caller&apos;s consent answer.</p>}
        />
        {quoteBank}
      </section>

      {/* 3. Pitches */}
      <section>
        <SectionHeading kicker="For the assigning desk" title="3 Untapped Story Pitches" />
        <div className="grid gap-5 lg:grid-cols-3">
          {report.pitches.map((p, i) => (
            <Card key={p.headline} className="flex flex-col p-5">
              <div className="flex items-center justify-between">
                <Kicker>Pitch {i + 1}</Kicker>
                <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">
                  <MapPin className="size-3" /> {p.town}
                </span>
              </div>
              <h3 className="mt-3 font-serif text-xl font-bold leading-snug">{p.headline}</h3>
              <p className="mt-1 font-serif text-sm italic text-ink/70">{p.dek}</p>
              <div className="mt-4 border-t border-rule pt-3">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-800">
                  <Lightbulb className="size-3.5" /> Why now
                </p>
                <p className="mt-1 text-sm leading-relaxed text-ink/85">{p.why_now}</p>
              </div>
              <ul className="mt-3 space-y-1">
                {p.evidence.map((e) => (
                  <li key={e} className="flex gap-1.5 text-xs text-muted">
                    <ArrowRight className="mt-0.5 size-3 shrink-0" /> {e}
                  </li>
                ))}
              </ul>
              <p className="mt-auto pt-4 text-xs">
                <span className="text-muted">Suggested beat: </span>
                <span className="font-medium">{p.beat}</span>
              </p>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Growth                                                              */
/* ------------------------------------------------------------------ */

function GrowthBrief({ report, quoteBank }: { report: GrowthReport; quoteBank: ReactNode }) {
  const maxObj = Math.max(...report.objections.map((o) => o.respondent_count), 1);

  return (
    <div className="animate-fade-up space-y-12">
      <section>
        <SectionHeading
          kicker={`${report.price_point} bundle test · ${report.respondent_total} interviews`}
          title="Willingness-to-Pay & Objection Breakdown"
        />
        <p className="mb-6 max-w-3xl font-serif text-xl leading-snug">{report.headline_finding}</p>
        <div className="grid gap-5 lg:grid-cols-2">
          <Card className="p-5">
            <Kicker className="mb-4 flex items-center gap-1.5">
              <BarChart3 className="size-3.5" /> Price sensitivity
            </Kicker>
            <ul className="space-y-4">
              {report.willingness_to_pay.map((b) => (
                <li key={b.label}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-sm font-medium">{b.label}</span>
                    <span className="text-xs tabular-nums text-muted">
                      {b.respondent_count} of {report.respondent_total}
                    </span>
                  </div>
                  <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-ink/[0.07]">
                    <div
                      className="h-full rounded-full bg-accent"
                      style={{ width: `${(b.respondent_count / report.respondent_total) * 100}%` }}
                    />
                  </div>
                  <p className="mt-1 text-xs text-muted">{b.detail}</p>
                </li>
              ))}
            </ul>
          </Card>
          <Card className="p-5">
            <Kicker className="mb-4 flex items-center gap-1.5">
              <CircleAlert className="size-3.5" /> Hesitation &amp; churn triggers voiced on calls
            </Kicker>
            <ul className="space-y-4">
              {[...report.objections].sort((a, b) => b.respondent_count - a.respondent_count).map((o) => (
                <li key={o.label}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-sm font-medium">{o.label}</span>
                    <span className="text-xs tabular-nums text-muted">
                      {o.respondent_count} mention{o.respondent_count === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-ink/[0.07]">
                    <div
                      className="h-full rounded-full bg-amber-500"
                      style={{ width: `${(o.respondent_count / maxObj) * 100}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <p className="mt-3 text-xs text-muted">
          Small sample: counts are respondents, not percentages of the readership. Use these to
          shape the next, larger round.
        </p>
      </section>

      <section>
        <SectionHeading kicker="Audio-backed" title="Reader Objection Cards" />
        {quoteBank}
      </section>

      <section>
        <SectionHeading kicker="AI rewrite" title="Paywall & Newsletter Copy" />
        <div className="space-y-5">
          {report.copy.map((c) => (
            <Card key={c.placement} className="overflow-hidden">
              <div className="flex items-center gap-2 border-b border-rule bg-paper px-5 py-2.5">
                <Megaphone className="size-3.5 text-muted" />
                <span className="text-xs font-semibold uppercase tracking-wider text-muted">
                  {c.placement}
                </span>
              </div>
              <div className="grid md:grid-cols-2">
                <div className="border-b border-rule p-5 md:border-r md:border-b-0">
                  <Kicker className="mb-2">Current generic pitch</Kicker>
                  <p className="text-[15px] leading-relaxed text-ink/60">{c.current}</p>
                </div>
                <div className="bg-accent-soft/50 p-5">
                  <Kicker className="mb-2 !text-accent">EaglePulse data-backed copy</Kicker>
                  <p className="font-serif text-lg leading-snug">{c.rewritten}</p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {c.sourced_phrases.map((s) => (
                      <span
                        key={s}
                        className="rounded bg-white/80 px-2 py-0.5 text-[11px] italic text-ink/70 ring-1 ring-inset ring-rule"
                        title="Respondent phrase this copy borrows from"
                      >
                        “{s}”
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </Card>
          ))}
          <div className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-700" />
            {report.copy_caveat}
          </div>
        </div>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function QuoteBank({
  mode,
  quotes,
  transcripts,
  selected,
  onSelect,
  onLaunchWave2,
}: {
  mode: Mode;
  quotes: QuoteClip[];
  transcripts: TranscriptRecord[];
  selected: string | null;
  onSelect: (town: string | null) => void;
  onLaunchWave2: (town: string) => void;
}) {
  const coverage = useCoverage(transcripts, quotes);
  const shown = selected ? quotes.filter((q) => matchTown(q.town)?.name === selected) : quotes;
  const covered = !!selected && coverage.byTown.has(selected);

  return (
    <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
      <div className="lg:sticky lg:top-4 lg:self-start">
        <CoverageMap
          mode={mode}
          coverage={coverage}
          selected={selected}
          onSelect={onSelect}
          quoteCount={shown.length}
          onLaunchWave2={onLaunchWave2}
        />
      </div>
      <div className="min-w-0">
        {selected && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md bg-accent-soft/60 px-3.5 py-2 text-sm">
            <span className="flex items-center gap-1.5">
              <MapPin className="size-3.5 text-accent" />
              Showing {shown.length} of {quotes.length} quotes from <strong>{selected}</strong>
            </span>
            <button type="button" onClick={() => onSelect(null)} className="text-xs font-medium text-accent hover:underline">
              Show all towns
            </button>
          </div>
        )}
        {shown.length ? (
          <QuoteGrid quotes={shown} transcripts={transcripts} />
        ) : (
          <EmptyState
            icon={<MapPin className="size-7" />}
            title={covered ? `No quotes from ${selected} made this brief` : `Nobody from ${selected} has been interviewed yet`}
            body={
              covered
                ? "Their full interviews are in the Live Transcript Feed."
                : "Use “Launch Wave 2 Follow-Up” on the map to draft a targeted interview for this town."
            }
          />
        )}
      </div>
    </div>
  );
}

function QuoteGrid({ quotes, transcripts }: { quotes: QuoteClip[]; transcripts: TranscriptRecord[] }) {
  const byId = new Map(transcripts.map((t) => [t.id, t]));
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      {quotes.map((q) => (
        <Card key={q.id} className="flex flex-col p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">
              {q.topic}
            </span>
            <ConsentBadge consent={q.consent} />
          </div>
          <Quote className="mt-4 size-6 text-accent/30" aria-hidden />
          <blockquote className="mt-1 flex-1 font-serif text-xl font-semibold leading-snug">
            {q.quote}
          </blockquote>
          <p className="mt-4 border-t border-rule pt-3 text-sm">
            <span className="font-semibold">— {q.speaker_label}</span>
            {q.consent === "verified" && <span className="text-muted">, {q.town.replace(", MA", "")}</span>}
          </p>
          <ConsentEvidence quote={q} text={q.consent_evidence ?? consentSnippet(byId.get(q.transcript_id))} />
          <div className="mt-3">
            <ClipButton clip={q} />
          </div>
        </Card>
      ))}
    </div>
  );
}

/** The resident's own "yes" to being quoted by name, so editors can see the permission. */
function ConsentEvidence({ quote, text }: { quote: QuoteClip; text: string | null }) {
  if (quote.consent !== "verified") return null;
  return (
    <p
      className="mt-2 flex gap-1.5 rounded bg-emerald-50/70 px-2 py-1.5 text-xs leading-snug text-emerald-950 ring-1 ring-inset ring-emerald-200/70"
      title="What the resident said when asked if the Eagle could quote them by first name and town"
    >
      <ShieldCheck className="mt-px size-3.5 shrink-0 text-emerald-700" aria-hidden />
      {text ? (
        <span>
          <span className="font-semibold">Said yes on the call:</span> <span className="italic">“{text}”</span>
        </span>
      ) : (
        <span>Consent verified on the call; the exact words aren&apos;t on file.</span>
      )}
    </p>
  );
}
