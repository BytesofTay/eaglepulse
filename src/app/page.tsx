"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { FileText, Mic, Radio } from "lucide-react";
import {
  API_URL,
  checkHealth,
  designSurvey,
  fetchTranscripts,
  fetchTranscriptsLive,
  isDemoForced,
  setDemoForced,
  subscribeDemoForced,
  synthesize,
  type DataSource,
  type Mode,
  type SurveyPlan,
  type SynthesisReport,
  type TranscriptRecord,
} from "@/lib/api";
import {
  DEFAULT_QUESTIONS,
  mockPlan,
  mockReport,
  mockTranscripts,
} from "@/lib/mockData";
import { Header } from "@/components/Header";
import { DesignTab } from "@/components/DesignTab";
import { TranscriptTab } from "@/components/TranscriptTab";
import { BriefTab } from "@/components/BriefTab";
import { AgentTrace } from "@/components/AgentTrace";
import { cx } from "@/components/ui";

type Tab = "design" | "transcripts" | "brief";

/** Tab 2 polls the backend this often while it is open (same cadence as the Agent Trace). */
const FEED_POLL_MS = 5000;
type PerMode<T> = Record<Mode, T>;

const EMPTY = {
  plans: { editorial: null, growth: null } as PerMode<SurveyPlan | null>,
  transcripts: { editorial: [], growth: [] } as PerMode<TranscriptRecord[]>,
  reports: { editorial: null, growth: null } as PerMode<SynthesisReport | null>,
};

export default function EaglePulseApp() {
  const [mode, setMode] = useState<Mode>("editorial");
  const [tab, setTab] = useState<Tab>("design");
  const [questions, setQuestions] = useState<PerMode<string>>({ ...DEFAULT_QUESTIONS });
  const [plans, setPlans] = useState(EMPTY.plans);
  const [transcripts, setTranscripts] = useState(EMPTY.transcripts);
  const [reports, setReports] = useState(EMPTY.reports);

  const [generating, setGenerating] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [synthesizing, setSynthesizing] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [source, setSource] = useState<DataSource | "checking">("checking");
  /** Bumped after each agent action so the trace drawer refetches right away. */
  const [traceTick, setTraceTick] = useState(0);
  const bumpTrace = () => setTraceTick((t) => t + 1);
  /** Town a Wave 2 follow-up was launched for from the coverage map (Tab 3 -> Tab 1). */
  const [wave2Town, setWave2Town] = useState<string | null>(null);
  /** Where each mode's transcript feed came from; demo feeds are never auto-refreshed. */
  const [feedSource, setFeedSource] = useState<PerMode<DataSource | null>>({ editorial: null, growth: null });
  const [newIds, setNewIds] = useState<Set<string>>(() => new Set());
  const [feedUpdatedAt, setFeedUpdatedAt] = useState<number | null>(null);
  const forced = useSyncExternalStore(subscribeDemoForced, isDemoForced, () => false);

  useEffect(() => {
    void checkHealth().then(setSource);
    // Deep-link for demos: /?demo=1&mode=growth&tab=brief
    const params = new URLSearchParams(window.location.search);
    const m = params.get("mode");
    if (m === "editorial" || m === "growth") setMode(m);
    const t = params.get("tab");
    if (t === "design" || t === "transcripts" || t === "brief") setTab(t);
    if (params.get("demo") === "1") {
      const modes: Mode[] = ["editorial", "growth"];
      setPlans(Object.fromEntries(modes.map((x) => [x, mockPlan(x, DEFAULT_QUESTIONS[x])])) as PerMode<SurveyPlan>);
      setTranscripts(Object.fromEntries(modes.map((x) => [x, mockTranscripts(x)])) as PerMode<TranscriptRecord[]>);
      setReports(Object.fromEntries(modes.map((x) => [x, mockReport(x)])) as PerMode<SynthesisReport>);
      setFeedSource({ editorial: "mock", growth: "mock" });
    }
  }, []);

  const plan = plans[mode];
  const calls = transcripts[mode];
  const report = reports[mode];

  // Auto-refresh the live transcript feed while Tab 2 is open.
  const callsRef = useRef(calls);
  useEffect(() => {
    callsRef.current = calls;
  }, [calls]);
  const autoRefresh = tab === "transcripts" && !forced && source === "live" && feedSource[mode] !== "mock";
  useEffect(() => {
    if (!autoRefresh) return;
    let stopped = false;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      const fresh = await fetchTranscriptsLive(mode);
      if (stopped || !fresh) return;
      setFeedUpdatedAt(Date.now());
      const current = callsRef.current;
      if (JSON.stringify(fresh) === JSON.stringify(current)) return;
      const known = new Set(current.map((c) => c.id));
      const added = fresh.filter((c) => !known.has(c.id)).map((c) => c.id);
      setTranscripts((t) => ({ ...t, [mode]: fresh }));
      setFeedSource((f) => ({ ...f, [mode]: "live" }));
      if (added.length && known.size) {
        setNewIds((prev) => new Set([...prev, ...added]));
        setTraceTick((n) => n + 1);
      }
    };
    void tick();
    const id = setInterval(tick, FEED_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [autoRefresh, mode]);

  const toggleForced = () => {
    const next = !forced;
    setDemoForced(next);
    if (next) {
      setSource("mock");
    } else {
      setSource("checking");
      void checkHealth().then(setSource);
    }
    setTraceTick((n) => n + 1);
  };
  const hasData =
    Object.values(plans).some(Boolean) ||
    Object.values(transcripts).some((t) => t.length > 0) ||
    Object.values(reports).some(Boolean);

  const generatePlan = async () => {
    setGenerating(true);
    const res = await designSurvey(questions[mode], mode);
    setSource(res.source);
    setPlans((p) => ({ ...p, [mode]: res.data }));
    setGenerating(false);
    bumpTrace();
  };

  const loadTranscripts = async () => {
    setFetching(true);
    const res = await fetchTranscripts(mode);
    setSource(res.source);
    setTranscripts((t) => ({ ...t, [mode]: res.data }));
    setFeedSource((f) => ({ ...f, [mode]: res.source }));
    setFeedUpdatedAt(Date.now());
    setFetching(false);
    bumpTrace();
  };

  const runSynthesis = async () => {
    setSynthesizing(true);
    const res = await synthesize(mode, calls.map((c) => c.id));
    setSource(res.source);
    setReports((r) => ({ ...r, [mode]: res.data }));
    setSynthesizing(false);
    bumpTrace();
  };

  const launchWave2 = (town: string, question: string) => {
    setQuestions((q) => ({ ...q, [mode]: question }));
    setWave2Town(town);
    setTab("design");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const loadDemo = () => {
    setLoadingDemo(true);
    // Short pause so the button state is visible; data is local and instant.
    setTimeout(() => {
      const modes: Mode[] = ["editorial", "growth"];
      setPlans(Object.fromEntries(modes.map((m) => [m, mockPlan(m, questions[m])])) as PerMode<SurveyPlan>);
      setTranscripts(Object.fromEntries(modes.map((m) => [m, mockTranscripts(m)])) as PerMode<TranscriptRecord[]>);
      setReports(Object.fromEntries(modes.map((m) => [m, mockReport(m)])) as PerMode<SynthesisReport>);
      setFeedSource({ editorial: "mock", growth: "mock" });
      setNewIds(new Set());
      setLoadingDemo(false);
    }, 350);
  };

  const reset = () => {
    setPlans(EMPTY.plans);
    setTranscripts(EMPTY.transcripts);
    setReports(EMPTY.reports);
    setQuestions({ ...DEFAULT_QUESTIONS });
    setWave2Town(null);
    setFeedSource({ editorial: null, growth: null });
    setNewIds(new Set());
    setTab("design");
  };

  const tabs: { id: Tab; step: number; label: string; icon: typeof Mic; meta: string }[] = [
    {
      id: "design",
      step: 1,
      label: "Design & Launch Campaign",
      icon: Mic,
      meta: plan ? "Plan ready" : "Start here",
    },
    {
      id: "transcripts",
      step: 2,
      label: "Live Transcript Feed",
      icon: Radio,
      meta: calls.length ? `${calls.length} interviews` : "Waiting",
    },
    {
      id: "brief",
      step: 3,
      label: mode === "editorial" ? "Newsroom Brief" : "Growth Brief",
      icon: FileText,
      meta: report ? "Synthesized" : "Not yet",
    },
  ];

  return (
    <div data-mode={mode} className="flex min-h-screen flex-col bg-paper text-ink">
      <Header
        mode={mode}
        onModeChange={setMode}
        callCount={calls.length}
        hasData={hasData}
        loadingDemo={loadingDemo}
        onLoadDemo={loadDemo}
        onReset={reset}
      />

      <nav aria-label="Workspace stages" className="border-b border-rule bg-paper">
        <div className="mx-auto flex max-w-7xl overflow-x-auto px-4 sm:px-6">
          {tabs.map((t) => {
            const active = tab === t.id;
            const done =
              (t.id === "design" && !!plan) ||
              (t.id === "transcripts" && calls.length > 0) ||
              (t.id === "brief" && !!report);
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                aria-current={active ? "step" : undefined}
                className={cx(
                  "group relative flex min-w-max items-center gap-3 px-4 py-3.5 text-left transition-colors",
                  active ? "text-ink" : "text-muted hover:text-ink",
                )}
              >
                <span
                  className={cx(
                    "grid size-7 place-items-center rounded-full text-xs font-semibold ring-1 ring-inset transition-colors",
                    active
                      ? "bg-accent text-white ring-accent"
                      : done
                        ? "bg-accent-soft text-accent ring-accent/30"
                        : "bg-card ring-rule",
                  )}
                >
                  {t.step}
                </span>
                <span>
                  <span className="flex items-center gap-1.5 text-sm font-semibold">
                    <t.icon className="size-3.5" /> {t.label}
                  </span>
                  <span className="block text-[11px] text-muted">{t.meta}</span>
                </span>
                {active && (
                  <span className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-accent" />
                )}
              </button>
            );
          })}
        </div>
      </nav>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">
        {tab === "design" && (
          <DesignTab
            key={mode}
            mode={mode}
            question={questions[mode]}
            onQuestionChange={(q) => setQuestions((s) => ({ ...s, [mode]: q }))}
            plan={plan}
            onPlanChange={(p) => setPlans((s) => ({ ...s, [mode]: p }))}
            generating={generating}
            onGenerate={() => {
              setWave2Town(null);
              void generatePlan();
            }}
            wave2Town={wave2Town}
            onDismissWave2={() => setWave2Town(null)}
            onCallsQueued={() => {
              setTab("transcripts");
              void loadTranscripts();
            }}
            onSource={setSource}
          />
        )}
        {tab === "transcripts" && (
          <TranscriptTab
            key={mode}
            transcripts={calls}
            loading={fetching}
            newIds={newIds}
            feed={
              autoRefresh
                ? { state: "live", updatedAt: feedUpdatedAt }
                : { state: forced ? "forced" : feedSource[mode] === "mock" ? "demo" : source === "live" ? "idle" : "offline" }
            }
            onFetch={loadTranscripts}
          />
        )}
        {tab === "brief" && (
          <BriefTab
            mode={mode}
            report={report}
            transcripts={calls}
            synthesizing={synthesizing}
            onSynthesize={runSynthesis}
            onLaunchWave2={launchWave2}
            onActivity={bumpTrace}
          />
        )}
        {(tab === "design" || tab === "brief") && (
          <div className="mt-8">
            <AgentTrace
              key={mode}
              mode={mode}
              plan={plan}
              transcripts={calls}
              report={report}
              refreshKey={traceTick}
            />
          </div>
        )}
      </main>

      <footer className="border-t border-rule">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-muted sm:px-6">
          <span>EaglePulse · Built for The Berkshire Eagle newsroom &amp; audience teams</span>
          <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            role="switch"
            aria-checked={forced}
            onClick={toggleForced}
            title="Serve the built-in demo data even when the backend is up, so a live failure can't break a demo. No real calls are placed while it's on."
            className="group inline-flex items-center gap-2 rounded px-1 py-0.5 hover:text-ink"
          >
            Force demo data
            <span
              className={cx(
                "relative h-4 w-7 rounded-full transition-colors",
                forced ? "bg-amber-500" : "bg-ink/15 group-hover:bg-ink/25",
              )}
            >
              <span
                className={cx(
                  "absolute top-0.5 left-0.5 size-3 rounded-full bg-white shadow-sm transition-transform",
                  forced && "translate-x-3",
                )}
              />
            </span>
          </button>
          {forced ? (
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 font-medium text-amber-900 ring-1 ring-inset ring-amber-300"
              title="Force Demo Data is on: every request uses built-in Berkshire County sample data."
            >
              <span className="size-1.5 rounded-full bg-amber-500" /> Demo Mode (Forced)
            </span>
          ) : source === "checking" ? (
            <span>Checking backend…</span>
          ) : source === "live" ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-700">
              <span className="size-1.5 rounded-full bg-emerald-500" /> Live Backend · {API_URL || "via this site's /api"}
            </span>
          ) : (
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 font-medium text-amber-900 ring-1 ring-inset ring-amber-300"
              title={`${API_URL || "The backend behind this site's /api"} is unreachable; showing built-in Berkshire County sample data.`}
            >
              <span className="size-1.5 rounded-full bg-amber-500" /> Demo Mode (Mock Backend)
            </span>
          )}
          </div>
        </div>
      </footer>
    </div>
  );
}
