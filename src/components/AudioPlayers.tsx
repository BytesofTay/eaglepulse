"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AudioWaveform, Pause, Play, Square, Volume2 } from "lucide-react";
import { formatTimestamp, type QuoteClip } from "@/lib/api";
import { cx } from "./ui";

export interface SeekRequest {
  t: number;
  /** Changes on every request so repeated clicks on the same turn still seek. */
  nonce: number;
}

/** Deterministic pseudo-waveform so each call has its own recognisable shape. */
function useWaveform(seed: string, bars: number) {
  return useMemo(() => {
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return Array.from({ length: bars }, (_, i) => {
      h ^= h << 13;
      h ^= h >>> 17;
      h ^= h << 5;
      const noise = ((h >>> 0) % 1000) / 1000;
      const envelope = 0.55 + 0.45 * Math.sin((i / bars) * Math.PI * 6);
      return 0.18 + 0.82 * noise * envelope;
    });
  }, [seed, bars]);
}

/* ------------------------------------------------------------------ */
/* Full-call recording player                                          */
/* ------------------------------------------------------------------ */

export function RecordingPlayer({
  url,
  durationSec,
  seed,
  seek,
  onTime,
}: {
  url: string | null;
  durationSec: number;
  seed: string;
  seek: SeekRequest | null;
  onTime?: (t: number) => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    if (!url || !seek || !audioRef.current) return;
    audioRef.current.currentTime = seek.t;
    void audioRef.current.play().catch(() => undefined);
  }, [url, seek]);

  if (url) {
    return (
      <div className="rounded-md border border-rule bg-paper p-3">
        <div className="mb-2 flex items-center gap-2 text-xs text-muted">
          <Volume2 className="size-3.5" /> Call recording
        </div>
        <audio
          ref={audioRef}
          controls
          preload="metadata"
          src={url}
          className="w-full"
          onTimeUpdate={(e) => onTime?.(e.currentTarget.currentTime)}
        />
      </div>
    );
  }

  return (
    <DemoTimeline
      key={seed}
      durationSec={durationSec}
      seed={seed}
      seek={seek}
      onTime={onTime}
    />
  );
}

/** Stand-in when no recording_url exists yet: a scrubbable call timeline. */
function DemoTimeline({
  durationSec,
  seed,
  seek,
  onTime,
}: {
  durationSec: number;
  seed: string;
  seek: SeekRequest | null;
  onTime?: (t: number) => void;
}) {
  const bars = useWaveform(seed, 72);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const onTimeRef = useRef(onTime);
  onTimeRef.current = onTime;

  useEffect(() => {
    if (!seek) return;
    setPos(seek.t);
    setPlaying(true);
  }, [seek]);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setPos((p) => {
        const next = p + 0.1;
        if (next >= durationSec) {
          setPlaying(false);
          return durationSec;
        }
        return next;
      });
    }, 100);
    return () => clearInterval(id);
  }, [playing, durationSec]);

  useEffect(() => {
    onTimeRef.current?.(pos);
  }, [pos]);

  const pct = durationSec ? pos / durationSec : 0;

  return (
    <div className="rounded-md border border-rule bg-paper p-3">
      <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <AudioWaveform className="size-3.5" />
          Recording pending · preview timeline
        </span>
        <span className="tabular-nums">
          {formatTimestamp(pos)} / {formatTimestamp(durationSec)}
        </span>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label={playing ? "Pause" : "Play"}
          onClick={() => {
            if (pos >= durationSec) setPos(0);
            setPlaying((p) => !p);
          }}
          className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-white hover:brightness-110"
        >
          {playing ? <Pause className="size-4" /> : <Play className="ml-0.5 size-4" />}
        </button>
        <div
          role="slider"
          tabIndex={0}
          aria-label="Seek call timeline"
          aria-valuemin={0}
          aria-valuemax={durationSec}
          aria-valuenow={Math.round(pos)}
          className="flex h-10 flex-1 cursor-pointer items-center gap-[2px]"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setPos(((e.clientX - r.left) / r.width) * durationSec);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") setPos((p) => Math.min(durationSec, p + 5));
            if (e.key === "ArrowLeft") setPos((p) => Math.max(0, p - 5));
          }}
        >
          {bars.map((h, i) => (
            <span
              key={i}
              className={cx(
                "flex-1 rounded-full transition-colors",
                i / bars.length < pct ? "bg-accent" : "bg-ink/15",
              )}
              style={{ height: `${Math.round(h * 100)}%` }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Quote clip button                                                   */
/* ------------------------------------------------------------------ */

/**
 * Plays the exact clip [clip_start, clip_end] from the recording when one
 * exists. Without a recording it reads the quote with the browser's speech
 * synthesizer and labels it clearly as a synthesized preview.
 */
export function ClipButton({ clip }: { clip: QuoteClip }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const length = Math.max(1, clip.clip_end - clip.clip_start);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const stop = () => {
    audioRef.current?.pause();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setPlaying(false);
    setProgress(0);
  };

  const play = () => {
    if (clip.recording_url && audioRef.current) {
      const a = audioRef.current;
      a.currentTime = clip.clip_start;
      void a.play().then(
        () => setPlaying(true),
        () => setPlaying(false),
      );
      return;
    }
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(clip.quote);
      u.rate = 0.98;
      const words = clip.quote.split(/\s+/).length;
      const estSec = Math.max(1.5, words / 2.6);
      const started = performance.now();
      const tick = window.setInterval(() => {
        setProgress(Math.min(1, (performance.now() - started) / 1000 / estSec));
      }, 80);
      u.onend = u.onerror = () => {
        window.clearInterval(tick);
        setPlaying(false);
        setProgress(0);
      };
      setPlaying(true);
      window.speechSynthesis.speak(u);
    }
  };

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={playing ? stop : play}
        className={cx(
          "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
          playing
            ? "border-accent bg-accent text-white"
            : "border-rule bg-card text-ink hover:border-accent hover:text-accent",
        )}
      >
        {playing ? <Square className="size-3" /> : <Play className="size-3" />}
        {playing ? "Stop" : "Play Audio Clip"}
        <span className="tabular-nums opacity-70">· {formatTimestamp(length)}</span>
      </button>
      <div className="h-1 flex-1 overflow-hidden rounded-full bg-ink/10">
        <div
          className="h-full bg-accent transition-[width] duration-100"
          style={{ width: `${progress * 100}%` }}
        />
      </div>
      {clip.recording_url ? (
        <audio
          ref={audioRef}
          preload="none"
          src={clip.recording_url}
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            setProgress(Math.min(1, (t - clip.clip_start) / length));
            if (t >= clip.clip_end) stop();
          }}
          onEnded={stop}
        />
      ) : (
        <span
          className="text-[10px] uppercase tracking-wider text-muted"
          title="No call recording is attached yet. This reads the verbatim transcript text with your browser's voice."
        >
          Synth preview
        </span>
      )}
    </div>
  );
}
