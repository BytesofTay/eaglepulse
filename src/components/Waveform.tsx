"use client";

import { useEffect, useRef } from "react";
import { cx } from "@/components/ui";

const BARS = 32;

/**
 * Live audio waveform. `levelRef` holds the current loudness (0..1) and is read
 * every animation frame, so fast-changing audio levels never re-render React.
 */
export default function Waveform({
  levelRef,
  active,
  tone = "accent",
  className,
}: {
  levelRef: React.RefObject<number>;
  active: boolean;
  tone?: "accent" | "ink";
  className?: string;
}) {
  const barsRef = useRef<Array<HTMLSpanElement | null>>([]);

  useEffect(() => {
    let frame = 0;
    let smooth = 0;
    const tick = (now: number) => {
      const target = active ? Math.min(1, Math.max(0, levelRef.current ?? 0)) : 0;
      smooth += (target - smooth) * 0.25;
      barsRef.current.forEach((bar, i) => {
        if (!bar) return;
        // Taller in the middle, with a gentle travelling ripple.
        const center = 1 - Math.abs(i - (BARS - 1) / 2) / (BARS / 2);
        const ripple = 0.55 + 0.45 * Math.sin(now / 140 + i * 0.7);
        const h = 0.08 + smooth * (0.35 + 0.65 * center) * ripple;
        bar.style.transform = `scaleY(${Math.min(1, h).toFixed(3)})`;
      });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active, levelRef]);

  return (
    <div
      aria-hidden
      className={cx("flex h-20 items-center justify-center gap-[3px]", className)}
    >
      {Array.from({ length: BARS }, (_, i) => (
        <span
          key={i}
          ref={(el) => {
            barsRef.current[i] = el;
          }}
          className={cx(
            "h-full w-1.5 origin-center rounded-full transition-colors duration-300",
            tone === "accent" ? "bg-accent" : "bg-ink/55",
          )}
          style={{ transform: "scaleY(0.08)" }}
        />
      ))}
    </div>
  );
}
