"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  CircleAlert,
  Copy,
  Globe,
  MapPin,
  PhoneOutgoing,
  ShieldCheck,
  Sparkles,
  UserRound,
  WandSparkles,
  X,
} from "lucide-react";
import {
  formatDuration,
  interviewLink,
  triggerOutboundCalls,
  type DataSource,
  type Mode,
  type OutreachResponse,
  type SurveyPlan,
} from "@/lib/api";
import { AmberBadge, Button, Card, EmptyState, Kicker, cx } from "./ui";

export function DesignTab({
  mode,
  question,
  onQuestionChange,
  plan,
  onPlanChange,
  generating,
  onGenerate,
  onCallsQueued,
  onSource,
  wave2Town = null,
  onDismissWave2,
}: {
  mode: Mode;
  question: string;
  onQuestionChange: (q: string) => void;
  plan: SurveyPlan | null;
  onPlanChange: (p: SurveyPlan) => void;
  generating: boolean;
  onGenerate: () => void;
  onCallsQueued: () => void;
  onSource: (s: DataSource) => void;
  wave2Town?: string | null;
  onDismissWave2?: () => void;
}) {
  useEffect(() => {
    if (wave2Town) document.getElementById("research-q")?.focus({ preventScroll: true });
  }, [wave2Town]);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="space-y-6">
        {wave2Town && (
          <div
            role="status"
            className="animate-fade-up flex items-start gap-3 rounded-md border border-accent/30 bg-accent-soft/70 px-4 py-3 text-sm"
          >
            <MapPin className="mt-0.5 size-4 shrink-0 text-accent" />
            <p className="flex-1">
              <strong>Wave 2 follow-up for {wave2Town}.</strong> The coverage map pre-filled a targeted
              research question. Review it, then generate a fresh 60-second guide
              {plan ? " (this replaces the current plan)" : ""}.
            </p>
            <button
              type="button"
              onClick={onDismissWave2}
              aria-label="Dismiss"
              className="rounded p-0.5 text-muted hover:bg-ink/5 hover:text-ink"
            >
              <X className="size-4" />
            </button>
          </div>
        )}
        <Card className={cx("p-5 sm:p-6", wave2Town && "ring-2 ring-accent/30")}>
          <label htmlFor="research-q" className="block">
            <Kicker>Research question</Kicker>
            <span className="mt-1 block font-serif text-lg font-semibold">
              {mode === "editorial"
                ? "What should the newsroom be listening for?"
                : "What do readers need to hear before they subscribe?"}
            </span>
          </label>
          <textarea
            id="research-q"
            value={question}
            onChange={(e) => onQuestionChange(e.target.value)}
            rows={3}
            className="mt-3 w-full resize-y rounded-md border border-rule bg-paper px-3.5 py-3 font-serif text-[17px] leading-relaxed outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
          />
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted">
              The Survey Architect drafts a 60-second guide; the Ethics &amp; Bias
              Auditor then rewrites any leading or loaded wording.
            </p>
            <Button
              onClick={onGenerate}
              loading={generating}
              disabled={!question.trim()}
              icon={<WandSparkles className="size-4" />}
            >
              {generating ? "Drafting plan…" : "Generate Interview Plan & Bias Check"}
            </Button>
          </div>
        </Card>

        {generating && !plan ? (
          <PlanSkeleton />
        ) : plan ? (
          <PlanCard plan={plan} onPlanChange={onPlanChange} />
        ) : (
          <EmptyState
            icon={<Sparkles className="size-7" />}
            title="No interview plan yet"
            body="Generate a plan from your research question, or load demo data from the header to explore the full workflow."
          />
        )}
      </div>

      <div className="space-y-6">
        <OutreachPanel
          key={plan?.id ?? "none"}
          plan={plan}
          onCallsQueued={onCallsQueued}
          onSource={onSource}
        />
        <ShareLinkCard plan={plan} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

const GUIDE_STEPS = [
  "Main question",
  "One follow-up: why they feel that way",
  "Quote-permission check",
  "First name, then town (one at a time), then goodbye, and the call ends",
];

function PlanCard({
  plan,
  onPlanChange,
}: {
  plan: SurveyPlan;
  onPlanChange: (p: SurveyPlan) => void;
}) {
  const [promptOpen, setPromptOpen] = useState(false);

  return (
    <Card className="animate-fade-up overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-rule bg-accent-soft/60 px-5 py-4 sm:px-6">
        <div>
          <Kicker>Generated interview plan</Kicker>
          <p className="mt-1 font-serif text-lg font-semibold leading-snug">
            {plan.research_question}
          </p>
        </div>
        <span className="shrink-0 text-xs text-muted">
          ~{formatDuration(plan.est_call_length_sec)} per call
        </span>
      </div>

      <div className="space-y-6 p-5 sm:p-6">
        {/* Bias check */}
        <div className="rounded-md border border-amber-200 bg-amber-50/60 p-4">
          <AmberBadge icon={<ShieldCheck className="size-3.5" />}>
            Journalism Bias Check ·{" "}
            {plan.bias_check.status === "passed" ? "Passed" : "Flagged"}
          </AmberBadge>
          <p className="mt-2 text-sm font-medium text-amber-950">
            {plan.bias_check.summary}
          </p>
          <ul className="mt-2 space-y-1.5">
            {plan.bias_check.changes.map((c) => (
              <li key={c} className="flex gap-2 text-sm text-amber-950/80">
                <Check className="mt-0.5 size-3.5 shrink-0 text-amber-700" />
                {c}
              </li>
            ))}
          </ul>
        </div>

        {/* Persona */}
        <div>
          <Kicker className="mb-2 flex items-center gap-1.5">
            <UserRound className="size-3.5" /> Target persona
          </Kicker>
          <h3 className="font-serif text-xl font-bold">{plan.target_persona.label}</h3>
          <p className="mt-1 text-sm leading-relaxed text-ink/80">
            {plan.target_persona.description}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {plan.target_persona.criteria.map((c) => (
              <span
                key={c}
                className="inline-flex items-center gap-1 rounded-full border border-rule bg-paper px-2.5 py-1 text-xs text-ink/80"
              >
                <MapPin className="size-3 text-muted" /> {c}
              </span>
            ))}
          </div>
        </div>

        {/* Questions */}
        <div>
          <Kicker className="mb-3">60-second interview guide</Kicker>
          <ol className="space-y-4">
            {plan.questions.map((q, i) => (
              <li key={q.id} className="flex gap-4">
                <span className="font-serif text-3xl font-bold leading-none text-accent/80">
                  {i + 1}
                </span>
                <div className="flex-1 border-b border-rule pb-4 last:border-0">
                  {GUIDE_STEPS[i] && (
                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-accent">
                      {GUIDE_STEPS[i]}
                    </p>
                  )}
                  <p className="font-serif text-[17px] leading-snug">“{q.text}”</p>
                  <p className="mt-1 text-xs text-muted">{q.intent}</p>
                  {q.original_text && (
                    <p className="mt-2 rounded bg-paper px-2.5 py-1.5 text-xs text-muted">
                      <span className="font-semibold text-amber-800">Rewritten from: </span>
                      <span className="line-through decoration-amber-600/60">
                        {q.original_text}
                      </span>
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>

        {/* System prompt */}
        <div className="rounded-md border border-rule">
          <button
            type="button"
            onClick={() => setPromptOpen((o) => !o)}
            aria-expanded={promptOpen}
            className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium hover:bg-paper"
          >
            Voice AI interviewer system prompt
            <span className="flex items-center gap-2 text-xs font-normal text-muted">
              Editable
              <ChevronDown
                className={cx("size-4 transition-transform", promptOpen && "rotate-180")}
              />
            </span>
          </button>
          {promptOpen && (
            <div className="border-t border-rule p-3">
              <textarea
                value={plan.system_prompt}
                onChange={(e) => onPlanChange({ ...plan, system_prompt: e.target.value })}
                rows={16}
                spellCheck={false}
                className="w-full resize-y rounded-md border border-rule bg-paper p-3 font-mono text-xs leading-relaxed outline-none focus:border-accent"
              />
              <p className="mt-1.5 text-xs text-muted">
                Edits are sent with the next outbound call batch.
              </p>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

function PlanSkeleton() {
  return (
    <Card className="space-y-4 p-6">
      {[60, 90, 75, 85, 50].map((w, i) => (
        <div
          key={i}
          className="h-4 animate-pulse rounded bg-ink/[0.06]"
          style={{ width: `${w}%` }}
        />
      ))}
    </Card>
  );
}

/* ------------------------------------------------------------------ */

const DEMO_NUMBERS = "+1 (413) 555-0192, +1 (413) 555-0147, +1 (413) 555-0118";

function parsePhones(raw: string) {
  return raw
    .split(/[,\n;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const digits = s.replace(/\D/g, "");
      const valid = digits.length === 10 || (digits.length === 11 && digits.startsWith("1"));
      return { raw: s, valid, e164: valid ? `+${digits.length === 10 ? "1" : ""}${digits}` : s };
    });
}

function OutreachPanel({
  plan,
  onCallsQueued,
  onSource,
}: {
  plan: SurveyPlan | null;
  onCallsQueued: () => void;
  onSource: (s: DataSource) => void;
}) {
  const [raw, setRaw] = useState(DEMO_NUMBERS);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<OutreachResponse | null>(null);
  const phones = useMemo(() => parsePhones(raw), [raw]);
  const valid = phones.filter((p) => p.valid);
  const invalid = phones.filter((p) => !p.valid);

  const send = async () => {
    if (!plan || valid.length === 0) return;
    setSending(true);
    const res = await triggerOutboundCalls(valid.map((p) => p.e164), plan);
    onSource(res.source);
    setResult(res.data);
    setSending(false);
  };

  return (
    <Card className="p-5">
      <Kicker className="flex items-center gap-1.5">
        <PhoneOutgoing className="size-3.5" /> Outreach launcher
      </Kicker>
      <h3 className="mt-1 font-serif text-lg font-bold">Outbound AI calls</h3>
      <label htmlFor="phones" className="mt-3 block text-xs font-medium text-muted">
        Phone numbers (comma-separated)
      </label>
      <textarea
        id="phones"
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
        rows={3}
        className="mt-1 w-full rounded-md border border-rule bg-paper px-3 py-2 text-sm tabular-nums outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
      />
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="text-emerald-700">{valid.length} valid</span>
        {invalid.length > 0 && (
          <span className="inline-flex items-center gap-1 text-rose-700">
            <CircleAlert className="size-3" /> {invalid.length} invalid:{" "}
            {invalid.map((p) => p.raw).join(", ")}
          </span>
        )}
      </div>

      <Button
        className="mt-4 w-full"
        onClick={send}
        loading={sending}
        disabled={!plan || valid.length === 0}
        icon={<PhoneOutgoing className="size-4" />}
      >
        Trigger Outbound AI Calls
      </Button>
      {!plan && (
        <p className="mt-2 text-center text-xs text-muted">Generate a plan first.</p>
      )}

      {result && (
        <div className="mt-4 animate-fade-up rounded-md border border-rule bg-paper p-3">
          <p className="text-xs text-muted">
            Campaign <span className="font-mono text-ink">{result.campaign_id}</span>
          </p>
          <ul className="mt-2 space-y-1.5">
            {result.calls.map((c) => (
              <li key={c.call_id} className="flex items-center justify-between text-sm">
                <span className="tabular-nums">{c.phone}</span>
                <span
                  className={cx(
                    "rounded-full px-2 py-0.5 text-[11px] font-medium capitalize",
                    c.status === "failed"
                      ? "bg-rose-50 text-rose-700"
                      : "bg-amber-50 text-amber-800",
                  )}
                >
                  {c.status}
                </span>
              </li>
            ))}
          </ul>
          <Button
            variant="ghost"
            className="mt-2 w-full text-xs"
            onClick={onCallsQueued}
            icon={<ArrowRight className="size-3.5" />}
          >
            Open Live Transcript Feed
          </Button>
        </div>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ */

const noopSubscribe = () => () => {};

function ShareLinkCard({ plan }: { plan: SurveyPlan | null }) {
  const [copied, setCopied] = useState(false);
  const [spanish, setSpanish] = useState(false);
  const slug = plan?.share_slug ?? "berkshire-01";
  // Server render uses localhost; the browser swaps in its real origin after hydration.
  const origin = useSyncExternalStore(
    noopSubscribe,
    () => window.location.origin,
    () => "http://localhost:3000",
  );
  const url = interviewLink(slug, origin) + (spanish ? "?lang=es" : "");
  const display = url.replace(/^https?:\/\//, "");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <Card className="p-5">
      <Kicker className="flex items-center gap-1.5">
        <Globe className="size-3.5" /> Shareable web voice link
      </Kicker>
      <div className="mt-1 flex items-center justify-between gap-2">
        <h3 className="font-serif text-lg font-bold">Talk in the browser</h3>
        <div role="radiogroup" aria-label="Interview language" className="inline-flex rounded-full border border-rule p-0.5 text-[11px]">
          {(
            [
              [false, "English"],
              [true, "Español"],
            ] as const
          ).map(([es, label]) => (
            <button
              key={label}
              type="button"
              role="radio"
              aria-checked={spanish === es}
              onClick={() => setSpanish(es)}
              className={cx(
                "rounded-full px-2 py-0.5 font-medium transition-colors",
                spanish === es ? "bg-accent text-white" : "text-muted hover:text-ink",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-sm text-ink/75">
        Respondents open the link or scan the code and speak with the interviewer, no
        phone call needed. Drop it in a newsletter or on a print page.
        {spanish && " The Spanish link opens the interview in Spanish, with a toggle back to English."}
      </p>
      <div className="mt-4 flex items-center gap-4">
        <div className={cx("rounded-md border border-rule bg-white p-2", !plan && "opacity-40")}>
          <QRCodeSVG value={url} size={96} fgColor="#141413" bgColor="#ffffff" level="M" />
        </div>
        <div className="min-w-0 flex-1">
          <span
            className={cx(
              "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium",
              plan ? "bg-emerald-50 text-emerald-800" : "bg-stone-100 text-stone-600",
            )}
          >
            <span
              className={cx(
                "size-1.5 rounded-full",
                plan ? "bg-emerald-500 animate-pulse-dot" : "bg-stone-400",
              )}
            />
            {plan ? "Link live" : "Draft: generate a plan to activate"}
          </span>
          <p className="mt-2 break-all font-mono text-xs leading-relaxed text-ink" title={url}>
            {display}
          </p>
        </div>
      </div>
      <Button
        variant="secondary"
        className="mt-4 w-full"
        onClick={copy}
        icon={copied ? <Check className="size-4 text-emerald-600" /> : <Copy className="size-4" />}
      >
        {copied ? "Link copied" : "Copy Interview Link"}
      </Button>
    </Card>
  );
}
