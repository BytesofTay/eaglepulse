"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowRight,
  BadgeCheck,
  ChevronDown,
  CircleAlert,
  Compass,
  CornerDownRight,
  Mic,
  MinusCircle,
  Newspaper,
  RefreshCw,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import {
  AGENTS,
  fetchTrace,
  type AgentName,
  type Mode,
  type SurveyPlan,
  type SynthesisReport,
  type TraceEvent,
  type TranscriptRecord,
} from "@/lib/api";
import { mockTrace } from "@/lib/mockTrace";
import { Card, cx } from "./ui";

const AGENT_META: Record<AgentName, { icon: LucideIcon; role: string }> = {
  "Survey Architect": { icon: Compass, role: "Drafts the 60-second guide" },
  "Ethics & Bias Auditor": { icon: ShieldCheck, role: "Neutralizes leading wording" },
  "Voice Field Reporter": { icon: Mic, role: "Runs phone & browser interviews" },
  "Consent Extractor": { icon: BadgeCheck, role: "Tags town, mood & consent" },
  "Newsroom Synthesizer": { icon: Newspaper, role: "Writes briefs & audio" },
};

const POLL_MS = 5000;

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" });

const ms = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}s` : `${n}ms`);

const shortRef = (ref: string) => (ref.length > 18 ? `${ref.slice(0, 16)}…` : ref);

function StatusIcon({ status, className }: { status: TraceEvent["status"]; className?: string }) {
  if (status === "error") return <CircleAlert className={cx("text-red-700", className)} aria-label="Error" />;
  if (status === "skipped") return <MinusCircle className={cx("text-muted", className)} aria-label="Skipped" />;
  return <BadgeCheck className={cx("text-accent", className)} aria-label="Done" />;
}

/**
 * Collapsible drawer showing timed hand-offs between the five agents.
 * Polls GET /api/trace while open; falls back to a demo replay of what is on screen.
 */
export function AgentTrace({
  mode,
  plan,
  transcripts,
  report,
  refreshKey,
}: {
  mode: Mode;
  plan: SurveyPlan | null;
  transcripts: TranscriptRecord[];
  report: SynthesisReport | null;
  refreshKey: number;
}) {
  const [open, setOpen] = useState(false);
  const [live, setLive] = useState<TraceEvent[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [anchor] = useState(() => Date.now());

  const load = useCallback(async () => {
    setLoading(true);
    setLive(await fetchTrace(mode));
    setLoading(false);
  }, [mode]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    if (!open) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [open, load]);

  const demo = useMemo(
    () => mockTrace(mode, { plan, transcripts, report }, anchor),
    [mode, plan, transcripts, report, anchor],
  );
  const usingLive = !!live && live.length > 0;
  const events = usingLive ? live : demo;
  const latest = useMemo(() => {
    const m = new Map<AgentName, TraceEvent>();
    for (const e of events) if (!m.has(e.agent)) m.set(e.agent, e);
    return m;
  }, [events]);

  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="agent-trace-log"
        className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-paper/70"
      >
        <span className="flex items-center gap-2.5">
          <Activity className="size-4 text-accent" />
          <span>
            <span className="block text-sm font-semibold">Agent Pipeline Trace</span>
            <span className="block text-[11px] text-muted">
              Five agents, each a separate model call · {events.length} timed step{events.length === 1 ? "" : "s"}
            </span>
          </span>
        </span>
        <span className="flex items-center gap-2">
          {usingLive ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-800 ring-1 ring-inset ring-emerald-200">
              <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" /> Live
            </span>
          ) : (
            <span
              className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-900 ring-1 ring-inset ring-amber-300"
              title={live ? "No live agent activity yet; replaying what's on screen." : "Backend unreachable or demo data forced; replaying what's on screen."}
            >
              Demo replay
            </span>
          )}
          <ChevronDown className={cx("size-4 text-muted transition-transform", open && "rotate-180")} />
        </span>
      </button>

      {/* Pipeline strip: last step per agent */}
      <ol className="flex items-stretch overflow-x-auto border-t border-rule px-3 py-2.5" aria-label="Agent pipeline">
        {AGENTS.map((agent, i) => {
          const meta = AGENT_META[agent];
          const last = latest.get(agent);
          return (
            <li key={agent} className="flex shrink-0 items-center">
              <div className="flex items-center gap-2 rounded-md px-2 py-1.5" title={meta.role}>
                <span
                  className={cx(
                    "grid size-7 shrink-0 place-items-center rounded-full ring-1 ring-inset",
                    !last
                      ? "bg-paper text-muted ring-rule"
                      : last.status === "error"
                        ? "bg-red-50 text-red-700 ring-red-200"
                        : "bg-accent-soft text-accent ring-accent/25",
                  )}
                >
                  <meta.icon className="size-3.5" />
                </span>
                <span className="leading-tight">
                  <span className="block text-xs font-semibold">{agent}</span>
                  <span className="block text-[10px] text-muted">
                    {last ? `${clock(last.started_at)} · ${last.status === "ok" ? "done" : last.status}` : meta.role}
                  </span>
                </span>
              </div>
              {i < AGENTS.length - 1 && <ArrowRight className="mx-0.5 size-3.5 shrink-0 text-ink/25" aria-hidden />}
            </li>
          );
        })}
      </ol>

      {open && (
        <div id="agent-trace-log" className="border-t border-rule bg-paper/50">
          <div className="flex items-center justify-between gap-3 px-5 py-2 text-[11px] text-muted">
            <span>
              Newest first ·{" "}
              {usingLive ? `GET /api/trace, refreshing every ${POLL_MS / 1000}s` : "replay of the data on screen"}
            </span>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium hover:bg-ink/5 hover:text-ink"
            >
              <RefreshCw className={cx("size-3", loading && "animate-spin")} /> Refresh
            </button>
          </div>
          {events.length === 0 ? (
            <p className="px-5 pb-5 text-sm text-muted">
              No agent activity yet. Generate an interview plan to start the pipeline.
            </p>
          ) : (
            <ol className="max-h-96 divide-y divide-rule overflow-y-auto border-t border-rule">
              {events.map((e, i) => {
                const prev = events[i + 1];
                const handoff = prev && prev.agent !== e.agent ? prev.agent : null;
                const Icon = AGENT_META[e.agent]?.icon ?? Activity;
                return (
                  <li key={e.id} className="grid grid-cols-[76px_minmax(0,1fr)_auto] gap-3 px-5 py-2.5">
                    <time dateTime={e.started_at} className="pt-0.5 font-mono text-[11px] tabular-nums text-muted">
                      {clock(e.started_at)}
                    </time>
                    <div className="min-w-0">
                      {handoff && (
                        <p className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-muted">
                          <CornerDownRight className="size-3" /> Hand-off from {handoff}
                        </p>
                      )}
                      <p className="flex flex-wrap items-center gap-x-1.5 text-sm">
                        <Icon className="size-3.5 text-accent" aria-hidden />
                        <span className="font-semibold">{e.agent}</span>
                        <span className="text-muted">· {e.action}</span>
                      </p>
                      {e.detail && <p className="mt-0.5 text-xs text-ink/75">{e.detail.replaceAll("->", "→")}</p>}
                      {e.ref && <p className="mt-0.5 font-mono text-[10px] text-muted">ref {shortRef(e.ref)}</p>}
                    </div>
                    <div className="flex flex-col items-end gap-0.5">
                      <StatusIcon status={e.status} className="size-4" />
                      <span className="text-[10px] tabular-nums text-muted">{ms(e.duration_ms)}</span>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      )}
    </Card>
  );
}
