"use client";

import { Database, Newspaper, RotateCcw, TrendingUp } from "lucide-react";
import type { Mode } from "@/lib/api";
import { Button, cx } from "./ui";

export function Header({
  mode,
  onModeChange,
  callCount,
  hasData,
  loadingDemo,
  onLoadDemo,
  onReset,
}: {
  mode: Mode;
  onModeChange: (m: Mode) => void;
  callCount: number;
  hasData: boolean;
  loadingDemo: boolean;
  onLoadDemo: () => void;
  onReset: () => void;
}) {
  return (
    <header className="border-b border-rule bg-paper/90 backdrop-blur supports-[backdrop-filter]:bg-paper/75">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
        <div className="flex items-center gap-3">
          <EagleMark />
          <div>
            <h1 className="font-serif text-2xl font-extrabold leading-none tracking-tight">
              EaglePulse
            </h1>
            <p className="mt-1 text-xs text-muted">
              Autonomous Voice Research Desk · The Berkshire Eagle
            </p>
          </div>
        </div>

        <div
          role="radiogroup"
          aria-label="Workspace mode"
          className="order-3 flex w-full rounded-full border border-rule bg-card p-1 sm:order-none sm:w-auto"
        >
          {(
            [
              { id: "editorial", label: "Editorial Mode", icon: Newspaper },
              { id: "growth", label: "Subscription Growth Mode", icon: TrendingUp },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              role="radio"
              aria-checked={mode === id}
              onClick={() => onModeChange(id)}
              className={cx(
                "flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors sm:flex-none sm:text-sm",
                mode === id ? "bg-accent text-white shadow-sm" : "text-muted hover:text-ink",
              )}
            >
              <Icon className="size-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span
            className={cx(
              "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium",
              callCount > 0
                ? "border-amber-300 bg-amber-50 text-amber-900"
                : "border-emerald-200 bg-emerald-50 text-emerald-800",
            )}
          >
            <span
              className={cx(
                "size-2 rounded-full animate-pulse-dot",
                callCount > 0 ? "bg-amber-500" : "bg-emerald-500",
              )}
            />
            {callCount > 0
              ? `${callCount} Call${callCount === 1 ? "" : "s"} Completed`
              : "Agent Ready"}
          </span>
          {hasData ? (
            <Button variant="secondary" onClick={onReset} icon={<RotateCcw className="size-3.5" />} className="px-3 py-1.5 text-xs">
              Reset
            </Button>
          ) : (
            <Button
              variant="secondary"
              onClick={onLoadDemo}
              loading={loadingDemo}
              icon={<Database className="size-3.5" />}
              className="px-3 py-1.5 text-xs"
            >
              Load Demo Data
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}

function EagleMark() {
  return (
    <div className="grid size-11 place-items-center rounded-md bg-accent text-white">
      <svg viewBox="0 0 32 32" className="size-7" aria-hidden>
        {/* Stylised pulse line rising into a wing */}
        <path
          d="M3 19h6l2.5-6 4 11 3-8 2 3H29"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M18 9c3-3 7-4 11-3-2 1-3.5 2.5-4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" opacity="0.7" />
      </svg>
    </div>
  );
}
