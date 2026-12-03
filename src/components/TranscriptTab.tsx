"use client";

import { useState } from "react";
import { Bot, Clock, Globe, MessagesSquare, Phone, RefreshCw, Sparkles } from "lucide-react";
import {
  formatDuration,
  formatTimestamp,
  type TranscriptRecord,
} from "@/lib/api";
import { RecordingPlayer, type SeekRequest } from "./AudioPlayers";
import { Button, Card, ConsentBadge, EmptyState, Kicker, SentimentTag, cx } from "./ui";

/** Matches the backend's speaker_label: a first name alone is enough once consent is verified. */
export function displayName(t: TranscriptRecord) {
  if (t.consent !== "verified" || !t.first_name || t.first_name === "Respondent") return "Anonymous respondent";
  return t.last_initial ? `${t.first_name} ${t.last_initial}.` : t.first_name;
}

export type FeedStatus =
  | { state: "live"; updatedAt: number | null }
  | { state: "forced" | "demo" | "idle" | "offline" };

function FeedIndicator({ feed }: { feed: FeedStatus }) {
  if (feed.state === "live") {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-800" aria-live="polite">
        <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" />
        Auto-refreshing
        {feed.updatedAt &&
          ` · ${new Date(feed.updatedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" })}`}
      </span>
    );
  }
  const label = {
    forced: "Auto-refresh off · demo data forced",
    demo: "Auto-refresh off · showing demo data",
    idle: "Auto-refresh paused",
    offline: "Auto-refresh off · backend offline",
  }[feed.state];
  return <span className="text-[11px] text-muted">{label}</span>;
}

export function TranscriptTab({
  transcripts,
  loading,
  onFetch,
  newIds,
  feed,
}: {
  transcripts: TranscriptRecord[];
  loading: boolean;
  onFetch: () => void;
  newIds: Set<string>;
  feed: FeedStatus;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = transcripts.find((t) => t.id === selectedId) ?? transcripts[0];

  if (transcripts.length === 0) {
    return (
      <EmptyState
        icon={<MessagesSquare className="size-7" />}
        title="No interviews yet"
        body={
          feed.state === "live"
            ? "Listening for new interviews. Completed calls and browser interviews appear here automatically."
            : feed.state === "forced"
              ? "Demo data is forced (see the footer switch), so Fetch Transcripts loads the demo interviews."
              : "Completed calls and browser interviews stream in here with the full turn-by-turn transcript."
        }
        action={
          <Button onClick={onFetch} loading={loading} icon={<RefreshCw className="size-4" />}>
            Fetch Transcripts
          </Button>
        }
      />
    );
  }

  const probes = transcripts.reduce(
    (n, t) => n + t.turns.filter((x) => x.adaptive_probe).length,
    0,
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[340px_minmax(0,1fr)]">
      <div>
        <div className="mb-1 flex items-center justify-between">
          <Kicker>
            {transcripts.length} interviews · {probes} adaptive probes
          </Kicker>
          <FeedIndicator feed={feed} />
        </div>
        <div className="mb-3 flex justify-end">
          <button
            onClick={onFetch}
            disabled={loading}
            className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink disabled:opacity-50"
          >
            <RefreshCw className={cx("size-3.5", loading && "animate-spin")} /> Refresh
          </button>
        </div>
        <ul className="space-y-2">
          {transcripts.map((t) => {
            const active = t.id === selected?.id;
            return (
              <li key={t.id}>
                <button
                  onClick={() => setSelectedId(t.id)}
                  className={cx(
                    "w-full rounded-lg border bg-card p-4 text-left transition",
                    active
                      ? "border-accent shadow-[inset_3px_0_0_var(--accent)]"
                      : "border-rule hover:border-ink/30",
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="flex items-center gap-1.5 font-serif text-[17px] font-bold leading-tight">
                        {displayName(t)}
                        {newIds.has(t.id) && (
                          <span className="rounded-full bg-accent px-1.5 py-px font-sans text-[10px] font-semibold uppercase tracking-wider text-white">
                            New
                          </span>
                        )}
                        {t.language === "es" && (
                          <span
                            className="rounded-full bg-accent-soft px-1.5 py-px font-sans text-[10px] font-semibold uppercase tracking-wider text-accent"
                            title="Interview conducted in Spanish"
                          >
                            ES
                          </span>
                        )}
                      </p>
                      <p className="text-sm text-muted">{t.town}</p>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs tabular-nums text-muted">
                      <Clock className="size-3" /> {formatDuration(t.duration_sec)}
                    </span>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <SentimentTag sentiment={t.sentiment} />
                    <ConsentBadge consent={t.consent} />
                    <span className="ml-auto text-muted" title={t.channel === "phone" ? "Phone call" : "Web voice link"}>
                      {t.channel === "phone" ? <Phone className="size-3.5" /> : <Globe className="size-3.5" />}
                    </span>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {selected && <TranscriptPane key={selected.id} record={selected} />}
    </div>
  );
}

function TranscriptPane({ record }: { record: TranscriptRecord }) {
  const [seek, setSeek] = useState<SeekRequest | null>(null);
  const [now, setNow] = useState(0);

  const activeIndex =
    now > 0 ? record.turns.reduce((idx, turn, i) => (turn.t <= now ? i : idx), -1) : -1;

  const started = new Date(record.started_at);

  return (
    <Card className="flex min-h-[560px] flex-col overflow-hidden">
      <div className="border-b border-rule p-5">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h3 className="font-serif text-2xl font-bold">{displayName(record)}</h3>
            <p className="text-sm text-muted">
              {record.town} · {record.channel === "phone" ? "Outbound call" : "Web voice link"} ·{" "}
              {started.toLocaleString("en-US", {
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
              })}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <SentimentTag sentiment={record.sentiment} />
            <ConsentBadge consent={record.consent} />
          </div>
        </div>
        <RecordingPlayer
          url={record.recording_url}
          durationSec={record.duration_sec}
          seed={record.id}
          seek={seek}
          onTime={setNow}
        />
      </div>

      <ol className="flex-1 space-y-4 overflow-y-auto p-5 lg:max-h-[68vh]">
        {record.turns.map((turn, i) => {
          const agent = turn.speaker === "agent";
          return (
            <li
              key={i}
              className={cx("flex gap-3", !agent && "flex-row-reverse")}
            >
              <div
                className={cx(
                  "mt-1 grid size-7 shrink-0 place-items-center rounded-full text-[11px] font-semibold",
                  agent ? "bg-accent text-white" : "bg-ink/10 text-ink",
                )}
                aria-hidden
              >
                {agent ? (
                  <Bot className="size-3.5" />
                ) : record.consent === "verified" ? (
                  record.first_name[0]
                ) : (
                  "A"
                )}
              </div>
              <div className={cx("max-w-[80%]", !agent && "text-right")}>
                <div
                  className={cx(
                    "mb-1 flex items-center gap-2 text-[11px] text-muted",
                    !agent && "justify-end",
                  )}
                >
                  <button
                    onClick={() => setSeek({ t: turn.t, nonce: Date.now() })}
                    className="tabular-nums hover:text-accent hover:underline"
                    title="Jump to this moment"
                  >
                    {formatTimestamp(turn.t)}
                  </button>
                  <span>{agent ? "EaglePulse agent" : displayName(record)}</span>
                  {turn.adaptive_probe && (
                    <span
                      title={turn.probe_reason}
                      className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-900 ring-1 ring-inset ring-amber-300"
                    >
                      <Sparkles className="size-3" /> AI Adaptive Probe
                    </span>
                  )}
                </div>
                <div
                  className={cx(
                    "inline-block rounded-lg px-3.5 py-2.5 text-left text-[15px] leading-relaxed transition-shadow",
                    agent
                      ? "bg-accent-soft text-ink"
                      : "border border-rule bg-paper text-ink",
                    turn.adaptive_probe && "ring-1 ring-amber-300",
                    i === activeIndex && "shadow-[0_0_0_2px_var(--accent)]",
                  )}
                >
                  {turn.text}
                </div>
                {turn.adaptive_probe && turn.probe_reason && (
                  <p className="mt-1 text-[11px] italic text-amber-800/80">
                    Why: {turn.probe_reason}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
