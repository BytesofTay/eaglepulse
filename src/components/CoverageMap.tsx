"use client";

import { useMemo, useState } from "react";
import { MapPin, Send, X } from "lucide-react";
import type { Mode, QuoteClip, Sentiment, TranscriptRecord } from "@/lib/api";
import {
  BERKSHIRE_TOWNS,
  COUNTY_PATH,
  LABELLED_TOWNS,
  MAP_H,
  MAP_W,
  ROADS,
  matchTown,
  project,
} from "@/lib/berkshire";
import { Button, Card, Kicker, cx } from "./ui";

const SCORE: Record<Sentiment, number> = { positive: 1, neutral: 0, mixed: 0, negative: -1 };

type Tone = "positive" | "mixed" | "negative";
const TONE: Record<Tone, { fill: string; dot: string; label: string }> = {
  positive: { fill: "fill-accent", dot: "bg-accent", label: "Mostly positive" },
  mixed: { fill: "fill-amber-500", dot: "bg-amber-500", label: "Mixed or neutral" },
  negative: { fill: "fill-red-700", dot: "bg-red-700", label: "Mostly negative" },
};

export interface TownCoverage {
  count: number;
  score: number;
  tone: Tone;
}

/** Per-town interview counts and average sentiment. */
export function useCoverage(transcripts: TranscriptRecord[], quotes: QuoteClip[]) {
  return useMemo(() => {
    const acc = new Map<string, { count: number; sum: number }>();
    let unplaced = 0;
    // Prefer transcripts; fall back to the brief's quotes when transcripts aren't loaded.
    const rows: { town: string; sentiment: Sentiment | null }[] = transcripts.length
      ? transcripts.map((t) => ({ town: t.town, sentiment: t.sentiment }))
      : [...new Map(quotes.map((q) => [q.transcript_id, { town: q.town, sentiment: null }])).values()];
    for (const r of rows) {
      const town = matchTown(r.town);
      if (!town) {
        unplaced++;
        continue;
      }
      const a = acc.get(town.name) ?? { count: 0, sum: 0 };
      a.count++;
      a.sum += r.sentiment ? SCORE[r.sentiment] : 0;
      acc.set(town.name, a);
    }
    const byTown = new Map<string, TownCoverage>();
    acc.forEach((a, name) => {
      const score = a.sum / a.count;
      byTown.set(name, { count: a.count, score, tone: score > 0.33 ? "positive" : score < -0.33 ? "negative" : "mixed" });
    });
    return { byTown, unplaced };
  }, [transcripts, quotes]);
}

const radius = (count: number) => Math.min(17, 6 + 3.2 * Math.sqrt(count));

/**
 * Schematic Berkshire County map. Covered towns are sized by interviews and
 * colored by sentiment; clicking one filters the quote bank, clicking a gap
 * offers a Wave 2 follow-up.
 */
export function CoverageMap({
  mode,
  coverage,
  selected,
  onSelect,
  quoteCount,
  onLaunchWave2,
}: {
  mode: Mode;
  coverage: ReturnType<typeof useCoverage>;
  selected: string | null;
  onSelect: (town: string | null) => void;
  quoteCount: number;
  onLaunchWave2: (town: string) => void;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const { byTown, unplaced } = coverage;
  const covered = byTown.size;
  const gaps = BERKSHIRE_TOWNS.filter((t) => !byTown.has(t.name)).sort((a, b) => b.pop - a.pop);
  const sel = selected ? byTown.get(selected) : undefined;
  // Draw covered towns last so they sit on top.
  const ordered = [...BERKSHIRE_TOWNS].sort((a, b) => Number(byTown.has(a.name)) - Number(byTown.has(b.name)));

  return (
    <Card className="p-4">
      <div className="flex items-baseline justify-between gap-2">
        <Kicker>Coverage map</Kicker>
        <span className="text-[11px] tabular-nums text-muted">
          {covered} of {BERKSHIRE_TOWNS.length} towns heard
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-ink/[0.07]">
        <div className="h-full rounded-full bg-accent" style={{ width: `${(covered / BERKSHIRE_TOWNS.length) * 100}%` }} />
      </div>

      <svg
        viewBox={`0 0 ${MAP_W} ${MAP_H}`}
        className="mx-auto mt-3 block w-full max-w-[300px]"
        role="group"
        aria-label={`Berkshire County coverage map: ${covered} of ${BERKSHIRE_TOWNS.length} towns have interviews`}
      >
        <path d={COUNTY_PATH} className="fill-paper stroke-ink/40" strokeWidth={1.2} strokeLinejoin="round" />
        {ROADS.map((r) => {
          const p = project(r.at[1], r.at[0]);
          return (
            <g key={r.label} aria-hidden>
              <path d={r.d} fill="none" className="stroke-ink/15" strokeWidth={1.4} strokeDasharray="4 3" />
              <text x={p.x} y={p.y} className="fill-ink/35 text-[8px] font-semibold uppercase tracking-wider">
                {r.label}
              </text>
            </g>
          );
        })}
        <text x={MAP_W / 2} y={MAP_H - 2} textAnchor="middle" className="fill-ink/30 text-[8px] uppercase tracking-[0.2em]" aria-hidden>
          Connecticut
        </text>
        <text x={MAP_W / 2 + 40} y={10} textAnchor="middle" className="fill-ink/30 text-[8px] uppercase tracking-[0.2em]" aria-hidden>
          Vermont
        </text>
        <text
          x={10}
          y={MAP_H / 2}
          textAnchor="middle"
          transform={`rotate(-90 10 ${MAP_H / 2})`}
          className="fill-ink/30 text-[8px] uppercase tracking-[0.2em]"
          aria-hidden
        >
          New York
        </text>

        {ordered.map((t) => {
          const { x, y } = project(t.lat, t.lon);
          const c = byTown.get(t.name);
          const isSel = selected === t.name;
          const showLabel = !!c || LABELLED_TOWNS.has(t.name) || isSel || hover === t.name;
          const r = c ? radius(c.count) : 3.6;
          const labelLeft = t.labelSide ? t.labelSide === "left" : x > MAP_W * 0.62;
          return (
            <g
              key={t.name}
              role="button"
              tabIndex={0}
              aria-pressed={isSel}
              aria-label={
                c
                  ? `${t.name}: ${c.count} interview${c.count === 1 ? "" : "s"}, ${TONE[c.tone].label.toLowerCase()}`
                  : `${t.name}: not heard from yet`
              }
              className="cursor-pointer outline-none [&:focus-visible>circle:first-child]:stroke-accent"
              onClick={() => onSelect(isSel ? null : t.name)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(isSel ? null : t.name);
                }
              }}
              onMouseEnter={() => setHover(t.name)}
              onMouseLeave={() => setHover((h) => (h === t.name ? null : h))}
            >
              <circle cx={x} cy={y} r={Math.max(r + 4, 10)} className="fill-transparent stroke-transparent" strokeWidth={2} />
              {isSel && <circle cx={x} cy={y} r={r + 3.5} className="fill-none stroke-ink" strokeWidth={1.5} />}
              <circle
                cx={x}
                cy={y}
                r={r}
                className={cx(
                  "transition-[r] duration-300",
                  c ? cx(TONE[c.tone].fill, "stroke-white") : "fill-card stroke-ink/40",
                  hover === t.name && !c && "stroke-accent",
                )}
                strokeWidth={c ? 1.5 : 1.2}
                strokeDasharray={c ? undefined : "2 1.5"}
              />
              {c && (
                <text x={x} y={y + 3} textAnchor="middle" className="pointer-events-none fill-white text-[8.5px] font-bold">
                  {c.count}
                </text>
              )}
              {showLabel && (
                <text
                  x={labelLeft ? x - r - 3 : x + r + 3}
                  y={y + 3}
                  textAnchor={labelLeft ? "end" : "start"}
                  className={cx(
                    "pointer-events-none text-[9.5px]",
                    c ? "fill-ink font-semibold" : "fill-ink/55",
                    t.city && "uppercase tracking-wide",
                  )}
                  style={{ paintOrder: "stroke", stroke: "var(--color-paper, #faf8f3)", strokeWidth: 3, strokeLinejoin: "round" }}
                >
                  {t.name}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-muted" aria-label="Legend">
        {(Object.keys(TONE) as Tone[]).map((k) => (
          <li key={k} className="flex items-center gap-1">
            <span className={cx("size-2.5 rounded-full", TONE[k].dot)} /> {TONE[k].label}
          </li>
        ))}
        <li className="flex items-center gap-1">
          <span className="size-2.5 rounded-full border border-dashed border-ink/50 bg-card" /> Not heard from yet
        </li>
      </ul>

      {/* Selection panel */}
      <div className="mt-4 border-t border-rule pt-3" aria-live="polite">
        {!selected ? (
          <p className="text-xs leading-relaxed text-muted">
            Click a town to filter the quote bank. Hollow towns have no interviews yet; click one to
            launch a targeted Wave 2 follow-up.
            {gaps.length > 0 && (
              <>
                {" "}
                Biggest gaps: <span className="font-medium text-ink">{gaps.slice(0, 4).map((g) => g.name).join(", ")}</span>.
              </>
            )}
          </p>
        ) : sel ? (
          <div>
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 font-serif text-base font-bold">
                <MapPin className="size-4 text-accent" /> {selected}
              </p>
              <button
                type="button"
                onClick={() => onSelect(null)}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted hover:bg-ink/5 hover:text-ink"
              >
                <X className="size-3" /> Clear
              </button>
            </div>
            <p className="mt-1 text-xs text-muted">
              {sel.count} interview{sel.count === 1 ? "" : "s"} · {TONE[sel.tone].label.toLowerCase()} ·{" "}
              {quoteCount
                ? `${quoteCount} quote${quoteCount === 1 ? "" : "s"} in this brief`
                : "no quotes from here made the brief (see the transcript feed)"}
            </p>
          </div>
        ) : (
          <div>
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 font-serif text-base font-bold">
                <MapPin className="size-4 text-muted" /> {selected}
              </p>
              <button
                type="button"
                onClick={() => onSelect(null)}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted hover:bg-ink/5 hover:text-ink"
              >
                <X className="size-3" /> Clear
              </button>
            </div>
            <p className="mt-1 text-xs text-muted">
              No {mode === "editorial" ? "residents" : "readers"} from {selected} have been interviewed yet.
            </p>
            <Button className="mt-3 w-full" onClick={() => onLaunchWave2(selected)} icon={<Send className="size-4" />}>
              Launch Wave 2 Follow-Up
            </Button>
          </div>
        )}
        {unplaced > 0 && (
          <p className="mt-2 text-[10.5px] text-muted">
            {unplaced} interview{unplaced === 1 ? "" : "s"} without a stated town {unplaced === 1 ? "isn't" : "aren't"} on the map.
          </p>
        )}
      </div>
    </Card>
  );
}
