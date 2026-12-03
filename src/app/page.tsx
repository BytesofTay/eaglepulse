"use client";

import { useEffect, useState } from "react";
import { FileText, Mic, Radio } from "lucide-react";
import {
  API_URL,
  checkHealth,
  designSurvey,
  fetchTranscripts,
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
import { cx } from "@/components/ui";

type Tab = "design" | "transcripts" | "brief";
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
    }
  }, []);

  const plan = plans[mode];
  const calls = transcripts[mode];
  const report = reports[mode];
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
  };

  const loadTranscripts = async () => {
    setFetching(true);
    const res = await fetchTranscripts(mode);
    setSource(res.source);
    setTranscripts((t) => ({ ...t, [mode]: res.data }));
    setFetching(false);
  };

  const runSynthesis = async () => {
    setSynthesizing(true);
    const res = await synthesize(mode, calls.map((c) => c.id));
    setSource(res.source);
    setReports((r) => ({ ...r, [mode]: res.data }));
    setSynthesizing(false);
  };

  const loadDemo = () => {
    setLoadingDemo(true);
    // Short pause so the button state is visible; data is local and instant.
    setTimeout(() => {
      const modes: Mode[] = ["editorial", "growth"];
      setPlans(Object.fromEntries(modes.map((m) => [m, mockPlan(m, questions[m])])) as PerMode<SurveyPlan>);
      setTranscripts(Object.fromEntries(modes.map((m) => [m, mockTranscripts(m)])) as PerMode<TranscriptRecord[]>);
      setReports(Object.fromEntries(modes.map((m) => [m, mockReport(m)])) as PerMode<SynthesisReport>);
      setLoadingDemo(false);
    }, 350);
  };

  const reset = () => {
    setPlans(EMPTY.plans);
    setTranscripts(EMPTY.transcripts);
    setReports(EMPTY.reports);
    setQuestions({ ...DEFAULT_QUESTIONS });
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
            onGenerate={generatePlan}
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
            onFetch={loadTranscripts}
          />
        )}
        {tab === "brief" && (
          <BriefTab
            mode={mode}
            report={report}
            transcriptCount={calls.length}
            synthesizing={synthesizing}
            onSynthesize={runSynthesis}
          />
        )}
      </main>

      <footer className="border-t border-rule">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-muted sm:px-6">
          <span>EaglePulse · Built for The Berkshire Eagle newsroom &amp; audience teams</span>
          {source === "checking" ? (
            <span>Checking backend…</span>
          ) : source === "live" ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-700">
              <span className="size-1.5 rounded-full bg-emerald-500" /> Live Backend · {API_URL}
            </span>
          ) : (
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 font-medium text-amber-900 ring-1 ring-inset ring-amber-300"
              title={`${API_URL} is unreachable; showing built-in Berkshire County sample data.`}
            >
              <span className="size-1.5 rounded-full bg-amber-500" /> Demo Mode (Mock Backend)
            </span>
          )}
        </div>
      </footer>
    </div>
  );
}
