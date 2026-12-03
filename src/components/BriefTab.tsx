"use client";

import {
  ArrowRight,
  BarChart3,
  CircleAlert,
  Lightbulb,
  MapPin,
  Megaphone,
  Newspaper,
  PenLine,
  Quote,
  Sparkles,
} from "lucide-react";
import type {
  EditorialReport,
  GrowthReport,
  Mode,
  QuoteClip,
  SynthesisReport,
} from "@/lib/api";
import { ClipButton } from "./AudioPlayers";
import { AmberBadge, Button, Card, ConsentBadge, EmptyState, Kicker, SectionHeading } from "./ui";

export function BriefTab({
  mode,
  report,
  transcriptCount,
  synthesizing,
  onSynthesize,
}: {
  mode: Mode;
  report: SynthesisReport | null;
  transcriptCount: number;
  synthesizing: boolean;
  onSynthesize: () => void;
}) {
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
        <Button
          onClick={onSynthesize}
          loading={synthesizing}
          disabled={transcriptCount === 0}
          icon={<Sparkles className="size-4" />}
        >
          {synthesizing ? "Synthesizing…" : "Synthesize Insights from Transcripts"}
        </Button>
      </Card>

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
        <EditorialBrief report={report} />
      ) : (
        <GrowthBrief report={report} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Editorial                                                           */
/* ------------------------------------------------------------------ */

function EditorialBrief({ report }: { report: EditorialReport }) {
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
        <QuoteGrid quotes={report.quotes} />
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

function GrowthBrief({ report }: { report: GrowthReport }) {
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
        <QuoteGrid quotes={report.quotes} />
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

function QuoteGrid({ quotes }: { quotes: QuoteClip[] }) {
  return (
    <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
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
          <div className="mt-3">
            <ClipButton clip={q} />
          </div>
        </Card>
      ))}
    </div>
  );
}
