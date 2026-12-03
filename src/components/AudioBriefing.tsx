"use client";

import { useEffect, useRef, useState } from "react";
import { AudioLines, Headphones, Pause, Play, RotateCcw, Volume2 } from "lucide-react";
import {
  fetchHealth,
  fetchSpeech,
  generateAudioBrief,
  formatTimestamp,
  type AudioBrief,
  type BriefQuote,
  type BriefSegment,
  type DataSource,
  type HealthInfo,
  type Mode,
  type SynthesisReport,
} from "@/lib/api";
import { segmentSeconds, shortTown } from "@/lib/audioBrief";
import Waveform from "./Waveform";
import { Card, cx } from "./ui";

type Phase = "idle" | "scripting" | "playing";
type Voice = "narrator" | "quote";

const pickVoices = (): Record<Voice, SpeechSynthesisVoice | null> => {
  const all = typeof window !== "undefined" && window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
  const en = all.filter((v) => v.lang.toLowerCase().startsWith("en"));
  const prefer = (names: string[]) => en.find((v) => names.some((n) => v.name.includes(n)));
  const narrator =
    prefer(["Samantha", "Google US English", "Aria", "Jenny", "Allison", "Ava"]) ?? en.find((v) => v.lang === "en-US") ?? en[0] ?? null;
  const quote = prefer(["Daniel", "Alex", "Guy", "Fred", "Google UK English Male"]) ?? en.find((v) => v !== narrator) ?? narrator;
  return { narrator, quote };
};

function quoteBadge(seg: BriefQuote): string {
  if (seg.play_real_audio) {
    return `Resident's own voice · ${formatTimestamp(seg.clip_start ?? 0)}–${formatTimestamp(seg.clip_end ?? 0)}`;
  }
  if (seg.consent === "anonymous") return "Read by host · anonymous, voice withheld";
  return "Read by host · no recording on file";
}

/**
 * "Voices of the Berkshires": a 60-second public-radio-style briefing. The
 * Newsroom Synthesizer writes the script; narration uses the backend TTS voice
 * when a key is set, otherwise the browser's voice; consented quotes with
 * recordings play in the resident's own voice.
 */
export function AudioBriefing({
  mode,
  report,
  brief,
  onBrief,
  onActivity,
}: {
  mode: Mode;
  report: SynthesisReport;
  brief: AudioBrief | null;
  onBrief: (b: AudioBrief, source: DataSource) => void;
  onActivity: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [current, setCurrent] = useState<number | null>(null);
  const [voiceLabel, setVoiceLabel] = useState<string>("Browser voice");
  const [scriptSource, setScriptSource] = useState<DataSource | null>(null);

  const tokenRef = useRef(0);
  const stopCurrentRef = useRef<(() => void) | null>(null);
  const levelRef = useRef(0);
  const healthRef = useRef<Promise<HealthInfo | null> | null>(null);
  const ttsCache = useRef(new Map<string, Promise<string | null>>());

  // Stop audio and free TTS blobs on unmount.
  useEffect(() => {
    const cache = ttsCache.current;
    // Plain mutable refs (not DOM nodes): the cleanup must see their latest values.
    const tokens = tokenRef;
    const stopCurrent = stopCurrentRef;
    return () => {
      tokens.current++;
      stopCurrent.current?.();
      if (typeof window !== "undefined") window.speechSynthesis?.cancel();
      cache.forEach((p) => void p.then((url) => url && URL.revokeObjectURL(url)));
    };
  }, []);

  const ttsUrl = (text: string) => {
    let p = ttsCache.current.get(text);
    if (!p) {
      p = fetchSpeech(text).then((blob) => (blob ? URL.createObjectURL(blob) : null));
      ttsCache.current.set(text, p);
    }
    return p;
  };

  const playUrl = (url: string, from?: number, to?: number) =>
    new Promise<boolean>((resolve) => {
      const audio = new Audio(url);
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(safety);
        audio.pause();
        audio.removeAttribute("src");
        resolve(ok);
      };
      const limit = from != null && to != null ? to - from + 8 : 90;
      const safety = setTimeout(() => done(true), limit * 1000);
      stopCurrentRef.current = () => done(true);
      audio.addEventListener("error", () => done(false), { once: true });
      audio.addEventListener("ended", () => done(true), { once: true });
      if (to != null) audio.addEventListener("timeupdate", () => audio.currentTime >= to && done(true));
      const start = () => audio.play().catch(() => done(false));
      if (from != null) {
        audio.addEventListener(
          "loadedmetadata",
          () => {
            audio.currentTime = from;
            void start();
          },
          { once: true },
        );
        audio.load();
      } else {
        void start();
      }
    });

  const speak = (text: string, voice: Voice) =>
    new Promise<void>((resolve) => {
      const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
      const words = text.split(/\s+/).length;
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(safety);
        resolve();
      };
      // Chrome sometimes never fires onend; never hang the briefing on it.
      const safety = setTimeout(done, (words / 2.2 + 4) * 1000);
      stopCurrentRef.current = () => {
        synth?.cancel();
        done();
      };
      if (!synth) return;
      const u = new SpeechSynthesisUtterance(text);
      const v = pickVoices()[voice];
      if (v) u.voice = v;
      u.rate = voice === "narrator" ? 1.02 : 0.97;
      u.pitch = voice === "narrator" ? 1 : 0.9;
      u.onend = done;
      u.onerror = done;
      synth.speak(u);
    });

  const playSegment = async (seg: BriefSegment, useTts: boolean) => {
    if (seg.kind === "quote" && seg.play_real_audio && seg.recording_url) {
      levelRef.current = 0.85;
      const ok = await playUrl(seg.recording_url, seg.clip_start ?? 0, seg.clip_end ?? undefined);
      if (ok) return;
    }
    levelRef.current = seg.kind === "quote" ? 0.7 : 0.5;
    if (useTts) {
      const url = await ttsUrl(seg.text);
      if (url && (await playUrl(url))) return;
    }
    await speak(seg.text, seg.kind === "quote" ? "quote" : "narrator");
  };

  const stop = () => {
    tokenRef.current++;
    stopCurrentRef.current?.();
    if (typeof window !== "undefined") window.speechSynthesis?.cancel();
    levelRef.current = 0;
    setPhase("idle");
    setCurrent(null);
  };

  const play = async (from = 0, fresh = false) => {
    stop();
    const token = tokenRef.current;
    let b = fresh ? null : brief;
    if (!b) {
      setPhase("scripting");
      const res = await generateAudioBrief(mode, report);
      if (tokenRef.current !== token) return;
      b = res.data;
      setScriptSource(res.source);
      onBrief(b, res.source);
      onActivity();
    }
    healthRef.current ??= fetchHealth();
    const health = await healthRef.current;
    if (tokenRef.current !== token) return;
    const useTts = !!health?.tts;
    setVoiceLabel(health?.tts === "elevenlabs" ? "ElevenLabs voice" : health?.tts === "openai" ? "OpenAI voice" : "Browser voice");
    if (useTts) b.segments.slice(from).forEach((s) => s.kind === "narration" && void ttsUrl(s.text));

    setPhase("playing");
    for (let i = from; i < b.segments.length; i++) {
      if (tokenRef.current !== token) return;
      setCurrent(i);
      await playSegment(b.segments[i], useTts);
    }
    if (tokenRef.current === token) {
      levelRef.current = 0;
      setPhase("idle");
      setCurrent(null);
    }
  };

  const segs = brief?.segments ?? [];
  const total = segs.reduce((s, seg) => s + segmentSeconds(seg), 0) || 1;
  const quotes = segs.filter((s): s is BriefQuote => s.kind === "quote");
  const ownVoice = quotes.filter((q) => q.play_real_audio).length;

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-4 bg-accent px-5 py-4 text-white">
        <button
          type="button"
          onClick={() => (phase === "idle" ? void play(0) : stop())}
          aria-label={phase === "idle" ? "Play 60s Newsroom Audio Briefing" : "Stop the briefing"}
          className="grid size-12 shrink-0 place-items-center rounded-full bg-white text-accent shadow-sm transition hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          {phase === "scripting" ? (
            <AudioLines className="size-5 animate-pulse" />
          ) : phase === "playing" ? (
            <Pause className="size-5" />
          ) : (
            <Play className="ml-0.5 size-5" />
          )}
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-white/70">
            Voices of the Berkshires · 60s audio briefing
          </p>
          <p className="font-serif text-lg font-bold leading-snug sm:truncate sm:text-xl">
            {phase === "scripting"
              ? "Newsroom Synthesizer is writing the script…"
              : brief
                ? brief.title
                : "Play 60s Newsroom Audio Briefing"}
          </p>
        </div>
        <div className="hidden w-40 sm:block">
          <Waveform levelRef={levelRef} active={phase === "playing"} tone="ink" className="h-10 [&>span]:bg-white/80" />
        </div>
      </div>

      {!brief ? (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-4 text-sm text-muted">
          <span className="flex items-center gap-1.5">
            <Headphones className="size-4" /> A public-radio-style script around the top verified quotes.
          </span>
          <span>Residents who agreed to be named are heard in their own voice.</span>
        </div>
      ) : (
        <>
          {/* Timeline: narration (grey), resident's own voice (green), quote read by host (amber) */}
          <div className="flex h-2 gap-0.5 px-5 pt-4" aria-hidden>
            {segs.map((s, i) => (
              <span
                key={i}
                style={{ flexGrow: segmentSeconds(s) }}
                className={cx(
                  "rounded-full transition-opacity",
                  s.kind === "narration" ? "bg-ink/20" : s.play_real_audio ? "bg-accent" : "bg-amber-500",
                  current != null && i !== current && "opacity-40",
                  current === i && "animate-pulse",
                )}
              />
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-2 text-[11px] text-muted">
            <span>
              ~{Math.round(total)}s · {quotes.length} quotes, {ownVoice} in the resident&apos;s own voice
            </span>
            <span className="flex items-center gap-3">
              <span>
                Script: {brief.source === "gemini" ? "Gemini 2.5 Flash" : "local template"}
                {scriptSource === "mock" && " (backend offline)"}
              </span>
              <span className="flex items-center gap-1">
                <Volume2 className="size-3" /> {voiceLabel}
              </span>
              <button
                type="button"
                onClick={() => void play(0, true)}
                disabled={phase === "scripting"}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium hover:bg-ink/5 hover:text-ink disabled:opacity-50"
              >
                <RotateCcw className="size-3" /> New script
              </button>
            </span>
          </div>

          <ol className="space-y-1.5 px-3 py-3">
            {segs.map((s, i) => (
              <li key={i}>
                <button
                  type="button"
                  onClick={() => void play(i)}
                  className={cx(
                    "w-full rounded-md px-3 py-2 text-left transition-colors",
                    current === i ? "bg-accent-soft ring-1 ring-inset ring-accent/30" : "hover:bg-paper",
                  )}
                  aria-current={current === i ? "true" : undefined}
                  title="Play from here"
                >
                  {s.kind === "narration" ? (
                    <p className="text-[15px] leading-relaxed text-ink/80">
                      <span className="mr-2 text-[10px] font-semibold uppercase tracking-wider text-muted">Host</span>
                      {s.text}
                    </p>
                  ) : (
                    <div className="border-l-2 border-accent pl-3">
                      <p className="font-serif text-lg font-semibold leading-snug">“{s.text}”</p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                        <span className="font-medium text-ink">
                          {s.speaker_label}
                          {s.consent === "verified" && `, ${shortTown(s.town)}`}
                        </span>
                        <span
                          className={cx(
                            "rounded-full px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset",
                            s.play_real_audio
                              ? "bg-accent-soft text-accent ring-accent/25"
                              : "bg-amber-50 text-amber-900 ring-amber-300",
                          )}
                        >
                          {quoteBadge(s)}
                        </span>
                      </p>
                    </div>
                  )}
                </button>
              </li>
            ))}
          </ol>
          <p className="border-t border-rule px-5 py-2.5 text-[11px] text-muted">
            A voice can identify someone, so only residents who agreed to be quoted by name are heard in
            their own voice. Anonymous quotes are read by the host.
          </p>
        </>
      )}
    </Card>
  );
}
