"use client";

/**
 * Respondent-facing browser voice interview ("Talk in the browser" link), in
 * English or Spanish.
 *
 * Config comes from GET /api/interview/{slug}?lang=. Vapi keys are taken from the
 * backend (VAPI_PUBLIC_KEY) or, failing that, NEXT_PUBLIC_VAPI_PUBLIC_KEY /
 * NEXT_PUBLIC_VAPI_ASSISTANT_ID. With no keys at all (or Force Demo Data on) the
 * page runs a clearly labelled Demo Simulation that places no call. The backend
 * never sends the private Vapi key or the webhook secret here.
 */

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  CircleCheck,
  Clock,
  FlaskConical,
  Languages,
  LoaderCircle,
  Mic,
  MicOff,
  PhoneOff,
  RotateCcw,
  ShieldCheck,
  TriangleAlert,
  UserRound,
} from "lucide-react";
import type Vapi from "@vapi-ai/web";
import {
  API_URL,
  formatDuration,
  isDemoForced,
  subscribeDemoForced,
  type Language,
  type Mode,
} from "@/lib/api";
import { mockPlan } from "@/lib/mockData";
import { Button, Card, Kicker, cx } from "@/components/ui";
import Waveform from "@/components/Waveform";

type StartOverrides = Parameters<Vapi["start"]>[1];

type InterviewConfig = {
  slug: string;
  mode: Mode;
  language?: Language;
  est_call_length_sec: number;
  assistant_overrides: Record<string, unknown>;
  vapi: { public_key: string; assistant_id: string } | null;
};

type Phase = "loading" | "missing" | "offline" | "ready" | "connecting" | "live" | "ended" | "failed";
type Line = { role: "agent" | "you"; text: string };
type VapiMessage = { type?: string; role?: string; transcriptType?: string; transcript?: string; status?: string };

const FRONTEND_KEYS =
  process.env.NEXT_PUBLIC_VAPI_PUBLIC_KEY && process.env.NEXT_PUBLIC_VAPI_ASSISTANT_ID
    ? {
        public_key: process.env.NEXT_PUBLIC_VAPI_PUBLIC_KEY,
        assistant_id: process.env.NEXT_PUBLIC_VAPI_ASSISTANT_ID,
      }
    : null;

/* ------------------------------------------------------------------ */
/* Copy                                                                */
/* ------------------------------------------------------------------ */

const CONSENT_Q: Record<Language, string> = {
  en: "Would it be OK for The Berkshire Eagle to quote you by first name and town, or would you prefer to stay anonymous?",
  es: "¿Está bien que The Berkshire Eagle publique sus palabras con su nombre de pila y su pueblo, o prefiere quedar en el anonimato?",
};

/** The steps after the quote question; mirrors CONSENT_CONFIRM, NAME_QUESTION etc. in backend/main.py. */
const CONSENT_CONFIRM_Q: Record<Language, string> = {
  en: "Just to confirm, is that a yes to quoting you by first name and town?",
  es: "Solo para confirmar, ¿eso es un sí a publicar sus palabras con su nombre de pila y su pueblo?",
};
const NAME_Q: Record<Language, string> = {
  en: "Before you go, what's your first name?",
  es: "Antes de terminar, ¿cuál es su nombre de pila?",
};
const TOWN_Q: Record<Language, string> = {
  en: "And what town do you live in?",
  es: "¿Y en qué pueblo vive?",
};
const TOWN_REPEAT_Q: Record<Language, string> = {
  en: "Sorry, which town in Berkshire County is that?",
  es: "Perdón, ¿en qué pueblo del condado de Berkshire?",
};
const CLOSING: Record<Language, string> = {
  en: "Thank you for talking with The Berkshire Eagle. Goodbye.",
  es: "Gracias por hablar con The Berkshire Eagle. Adiós.",
};
/**
 * The interviewer says these words only in the closing line (mirrors END_CALL_PHRASES). The page
 * hangs up once that line has played: a hang-up from Vapi's side reaches the browser as an error
 * and read as "the connection dropped".
 */
const CLOSING_WORDS = /goodbye|adi[oó]s/i;

const WEB_GREETING: Record<Language, Record<Mode, string>> = {
  en: {
    editorial:
      "Hi, I'm an AI research interviewer for The Berkshire Eagle newsroom. Thanks for stopping by. Do you have about a minute to tell us what's going on in your town?",
    growth:
      "Hi, I'm an AI research interviewer for The Berkshire Eagle. Thanks for stopping by. Do you have about a minute to share how you keep up with local news?",
  },
  es: {
    editorial:
      "Hola, soy un entrevistador de inteligencia artificial de la redacción de The Berkshire Eagle. Gracias por pasar. ¿Tiene más o menos un minuto para contarnos qué está pasando en su pueblo?",
    growth:
      "Hola, soy un entrevistador de inteligencia artificial de The Berkshire Eagle. Gracias por pasar. ¿Tiene más o menos un minuto para contarnos cómo se mantiene al día con las noticias locales?",
  },
};

/** Mirrors SPANISH_DIRECTIVE in backend/main.py, for the offline fallback. */
const SPANISH_DIRECTIVE = `

LANGUAGE
- This interview is in Spanish. Speak Spanish for the whole conversation and address the resident as "usted".
- Translate the questions above naturally, keeping their meaning and neutrality exactly.
- Ask for quote permission in Spanish: "${CONSENT_Q.es}" To confirm an unclear answer: "${CONSENT_CONFIRM_Q.es}"
- Ask for name and town in Spanish, one at a time: "${NAME_Q.es}" (only if they agreed to be quoted), then "${TOWN_Q.es}" (if the answer is cut off or names only the county or a region: "${TOWN_REPEAT_Q.es}")
- End by saying exactly: "${CLOSING.es}" Say "adiós" only in this closing line: saying it ends the call.
- If the resident would rather speak English, switch to English.
- In a crisis, give 988 (press 2 for Spanish); in an emergency, 911.`;

const COPY = {
  en: {
    desk: "Community listening desk",
    language: "Interview language",
    simTitle: "Demo Simulation.",
    simBody: "Voice keys aren't set, so no real call is placed and nothing is recorded. The resident in this demo is fictional.",
    simForced: "Demo data is forced on this device, so no real call is placed and nothing is recorded. The resident in this demo is fictional.",
    loading: "Loading your interview…",
    missingTitle: "This interview link has expired",
    missingBody: "Thanks for wanting to share your view. Look for a newer link from The Berkshire Eagle.",
    offlineTitle: "We couldn't reach the interview service",
    offlineBody: "Please check your connection and try again.",
    tryAgain: "Try again",
    kicker: "About a one-minute voice interview",
    title: (topic: string) => `Tell The Berkshire Eagle about ${topic}`,
    topic: { editorial: "what's going on in your town", growth: "how you keep up with local news" } as Record<Mode, string>,
    pointAi: (
      <>
        You&apos;ll talk with an <strong>AI interviewer</strong>, not a person.
      </>
    ),
    pointTime: (sec: number) =>
      `${sec <= 75 ? "About a minute" : `About ${Math.round(sec / 60)} minutes`}: one question, one follow-up about why you feel that way, then your first name and town.`,
    pointRecord: "The conversation is recorded so reporters can check quotes against your own words.",
    pointChoice: "At the end, you choose: quoted by first name and town, or kept anonymous.",
    startDemo: "Start 60-second demo",
    startReal: "Start 60-second interview",
    hintDemo: "Plays a scripted demo conversation with your browser's voice.",
    hintReal: "Your browser will ask to use your microphone.",
    connecting: "Connecting",
    demoLive: "Demo · live",
    onAir: "On air",
    startingDemo: "Starting the demo…",
    connectingMic: "Connecting… allow the microphone if asked.",
    agentSpeaking: "The interviewer is speaking",
    demoAnswering: "The demo resident is answering",
    youSpeaking: "You're speaking",
    muted: "You're muted",
    listening: "Listening…",
    captionsEmpty: "Live captions appear here.",
    roleAgent: "Interviewer (AI)",
    roleDemo: "Demo resident",
    roleYou: "You",
    mute: "Mute",
    unmute: "Unmute",
    end: "End interview",
    demoDoneTitle: "Demo complete",
    demoDoneBody:
      "In a real interview, the transcript and recording now go to the newsroom, where the Consent Extractor tags the town, sentiment and quote permission.",
    thanksTitle: "Thank you",
    thanksBody:
      "Your answers went to The Berkshire Eagle newsroom. If you said yes, a reporter may quote you by first name and town; otherwise you stay anonymous.",
    replay: "Replay demo",
    crisis: "If you're in crisis, call or text 988. In an emergency, call 911.",
    micBlocked: "Your browser blocked the microphone. Allow microphone access for this page, then try again.",
    dropped: "The connection dropped. Please try again in a moment.",
  },
  es: {
    desk: "Mesa de escucha comunitaria",
    language: "Idioma de la entrevista",
    simTitle: "Simulación de demostración.",
    simBody:
      "Las claves de voz no están configuradas, así que no se hace ninguna llamada real ni se graba nada. El residente de esta demostración es ficticio.",
    simForced:
      "Los datos de demostración están activados en este dispositivo, así que no se hace ninguna llamada real ni se graba nada. El residente de esta demostración es ficticio.",
    loading: "Cargando su entrevista…",
    missingTitle: "Este enlace de entrevista ya venció",
    missingBody: "Gracias por querer compartir su opinión. Busque un enlace más reciente de The Berkshire Eagle.",
    offlineTitle: "No pudimos conectar con el servicio de entrevistas",
    offlineBody: "Revise su conexión e inténtelo de nuevo.",
    tryAgain: "Intentar de nuevo",
    kicker: "Una entrevista de voz de más o menos un minuto",
    title: (topic: string) => `Cuéntele a The Berkshire Eagle ${topic}`,
    topic: {
      editorial: "qué está pasando en su pueblo",
      growth: "cómo se mantiene al día con las noticias locales",
    } as Record<Mode, string>,
    pointAi: (
      <>
        Va a hablar con un <strong>entrevistador de inteligencia artificial</strong>, no con una persona.
      </>
    ),
    pointTime: (sec: number) =>
      `${sec <= 75 ? "Más o menos un minuto" : `Unos ${Math.round(sec / 60)} minutos`}: una pregunta, otra sobre por qué piensa así, y luego su nombre y su pueblo.`,
    pointRecord: "La conversación se graba para que los periodistas puedan verificar las citas con sus propias palabras.",
    pointChoice:
      "Al final, usted decide: que publiquemos sus palabras con su nombre de pila y su pueblo, o que quede en el anonimato.",
    startDemo: "Iniciar demostración de 60 segundos",
    startReal: "Iniciar entrevista de 60 segundos",
    hintDemo: "Reproduce una conversación de demostración con la voz de su navegador.",
    hintReal: "Su navegador le pedirá permiso para usar el micrófono.",
    connecting: "Conectando",
    demoLive: "Demo · en vivo",
    onAir: "Al aire",
    startingDemo: "Iniciando la demostración…",
    connectingMic: "Conectando… permita el micrófono si se lo piden.",
    agentSpeaking: "Habla el entrevistador",
    demoAnswering: "Responde el residente de la demostración",
    youSpeaking: "Usted está hablando",
    muted: "Su micrófono está silenciado",
    listening: "Escuchando…",
    captionsEmpty: "Aquí aparecen los subtítulos en vivo.",
    roleAgent: "Entrevistador (IA)",
    roleDemo: "Residente (demo)",
    roleYou: "Usted",
    mute: "Silenciar",
    unmute: "Activar micrófono",
    end: "Terminar entrevista",
    demoDoneTitle: "Demostración terminada",
    demoDoneBody:
      "En una entrevista real, la transcripción y la grabación pasan ahora a la redacción, donde el Consent Extractor identifica el pueblo, el sentimiento y el permiso para citar.",
    thanksTitle: "Gracias",
    thanksBody:
      "Sus respuestas llegaron a la redacción de The Berkshire Eagle. Si dijo que sí, un periodista puede publicar sus palabras con su nombre de pila y su pueblo; si no, queda en el anonimato.",
    replay: "Repetir demostración",
    crisis:
      "Si está en crisis, llame al 988 y marque 2 para español, o envíe un mensaje de texto al 988. En una emergencia, llame al 911.",
    micBlocked: "Su navegador bloqueó el micrófono. Permita el acceso al micrófono para esta página e inténtelo de nuevo.",
    dropped: "Se cortó la conexión. Inténtelo de nuevo en un momento.",
  },
} satisfies Record<Language, unknown>;

/** Fictional demo conversations in the 60-second shape: question, why, consent, name, town, goodbye. */
const SIMULATION: Record<Language, Record<Mode, Line[]>> = {
  en: {
    editorial: [
      { role: "agent", text: WEB_GREETING.en.editorial },
      { role: "you", text: "Sure, I've got a minute." },
      { role: "agent", text: "What's something happening in your town lately that you find yourself talking about with neighbors?" },
      { role: "you", text: "The bridge on our road has been down to one lane since spring, and nobody can tell us when it reopens." },
      { role: "agent", text: "What makes that important to you?" },
      { role: "you", text: "The school bus detours around it now, so my daughter is on the bus forty minutes each way." },
      { role: "agent", text: CONSENT_Q.en },
      { role: "you", text: "Yes, that's fine." },
      { role: "agent", text: NAME_Q.en },
      { role: "you", text: "Dana." },
      { role: "agent", text: TOWN_Q.en },
      { role: "you", text: "Cheshire." },
      { role: "agent", text: CLOSING.en },
    ],
    growth: [
      { role: "agent", text: WEB_GREETING.en.growth },
      { role: "you", text: "Sure." },
      { role: "agent", text: "If a digital bundle of The Berkshire Eagle and BerkshiresWeek cost $14.99 a month, how would you think about that?" },
      { role: "you", text: "I'd think about it. I use BerkshiresWeek for weekend plans, but fifteen a month adds up." },
      { role: "agent", text: "What makes you feel that way?" },
      { role: "you", text: "We're only up here May through October. I'd pay if I could pause it for the winter." },
      { role: "agent", text: CONSENT_Q.en },
      { role: "you", text: "I'd rather stay anonymous." },
      { role: "agent", text: TOWN_Q.en },
      { role: "you", text: "Lenox." },
      { role: "agent", text: CLOSING.en },
    ],
  },
  es: {
    editorial: [
      { role: "agent", text: WEB_GREETING.es.editorial },
      { role: "you", text: "Sí, tengo un minuto." },
      { role: "agent", text: "¿Qué está pasando últimamente en su pueblo que usted comenta con sus vecinos?" },
      { role: "you", text: "Cambiaron el horario del autobús en Pittsfield, y ahora el último sale antes de que yo termine mi turno." },
      { role: "agent", text: "¿Por qué es importante eso para usted?" },
      { role: "you", text: "Porque no tengo carro, y pagar un taxi tres noches por semana me cuesta casi un día de trabajo al mes." },
      { role: "agent", text: CONSENT_Q.es },
      { role: "you", text: "Bueno, supongo." },
      { role: "agent", text: CONSENT_CONFIRM_Q.es },
      { role: "you", text: "Sí." },
      { role: "agent", text: NAME_Q.es },
      { role: "you", text: "Rosa." },
      { role: "agent", text: TOWN_Q.es },
      { role: "you", text: "Pittsfield." },
      { role: "agent", text: CLOSING.es },
    ],
    growth: [
      { role: "agent", text: WEB_GREETING.es.growth },
      { role: "you", text: "Claro." },
      { role: "agent", text: "Si un paquete digital de The Berkshire Eagle y BerkshiresWeek costara 14.99 dólares al mes, ¿qué pensaría de eso?" },
      { role: "you", text: "Lo pensaría. Leo las noticias en el teléfono, pero casi todo está en inglés." },
      { role: "agent", text: "¿Por qué piensa así?" },
      { role: "you", text: "Si hubiera algunas noticias en español, para mis papás, sí pagaría." },
      { role: "agent", text: CONSENT_Q.es },
      { role: "you", text: "Mejor anónimo, por favor." },
      { role: "agent", text: TOWN_Q.es },
      { role: "you", text: "Great Barrington." },
      { role: "agent", text: CLOSING.es },
    ],
  },
};

/** Offline fallback: build the call config from the bundled demo plan. */
function offlineConfig(slug: string, lang: Language): InterviewConfig {
  const mode: Mode = slug.includes("bundle") ? "growth" : "editorial";
  const plan = mockPlan(mode, "");
  return {
    slug: plan.share_slug,
    mode,
    language: lang,
    est_call_length_sec: plan.est_call_length_sec,
    assistant_overrides: {
      firstMessage: WEB_GREETING[lang][mode],
      variableValues: {
        eaglepulse_system_prompt: plan.system_prompt + (lang === "es" ? SPANISH_DIRECTIVE : ""),
        eaglepulse_mode: mode,
        eaglepulse_plan_id: plan.id,
        eaglepulse_language: lang,
      },
      metadata: { plan_id: plan.id, mode, slug: plan.share_slug, channel: "web", language: lang },
      ...(lang === "es" ? { transcriber: { provider: "deepgram", model: "nova-3", language: "multi" } } : {}),
    },
    vapi: null,
  };
}

function describeError(err: unknown, lang: Language): string {
  const text = JSON.stringify(err ?? "") + String((err as Error)?.message ?? "");
  return /NotAllowed|Permission|denied/i.test(text) ? COPY[lang].micBlocked : COPY[lang].dropped;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function InterviewRoom({ slug, initialLang = "en" }: { slug: string; initialLang?: Language }) {
  const [lang, setLang] = useState<Language>(initialLang);
  const [config, setConfig] = useState<InterviewConfig | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [speaker, setSpeaker] = useState<"agent" | "you" | null>(null);
  const [muted, setMuted] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [simRun, setSimRun] = useState(false);
  const forced = useSyncExternalStore(subscribeDemoForced, isDemoForced, () => false);

  const vapiRef = useRef<Vapi | null>(null);
  const phaseRef = useRef<Phase>("loading");
  const levelRef = useRef(0);
  const agentLevelRef = useRef(0);
  const simTokenRef = useRef(0);
  const agentTalkingRef = useRef(false);
  const quietSinceRef = useRef(0);
  const serverEndedRef = useRef(false);
  const wrapTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const captionsRef = useRef<HTMLDivElement>(null);

  const t = COPY[lang];
  const keys = forced ? null : (config?.vapi ?? FRONTEND_KEYS);
  const simulation = !keys;
  const target = config?.est_call_length_sec ?? 60;
  // Don't start a call until the config for the chosen language has arrived.
  const configReady = !!config && (config.language ?? "en") === lang;

  const go = (next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  };

  // Load this link's interview config for the chosen language (bundled demo plan offline).
  useEffect(() => {
    let cancelled = false;
    const done = (c: InterviewConfig | null, next: Phase) => {
      if (cancelled) return;
      if (c) setConfig(c);
      if (["loading", "ready", "failed", "missing"].includes(phaseRef.current)) {
        phaseRef.current = next;
        setPhase(next);
      }
    };
    if (forced) {
      done(offlineConfig(slug, lang), "ready");
      return () => {
        cancelled = true;
      };
    }
    fetch(`${API_URL}/api/interview/${encodeURIComponent(slug)}?lang=${lang}`)
      .then(async (res) => {
        if (res.status === 404) return done(null, "missing");
        if (!res.ok) throw new Error(String(res.status));
        const c = (await res.json()) as InterviewConfig;
        done({ ...c, language: c.language ?? lang }, "ready");
      })
      .catch(() => {
        // Backend unreachable: still usable with frontend keys or as a simulation.
        done(offlineConfig(slug, lang), "ready");
      });
    return () => {
      cancelled = true;
    };
  }, [slug, lang, forced]);

  // Call timer.
  useEffect(() => {
    if (phase !== "live") return;
    const started = Date.now();
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 250);
    return () => clearInterval(id);
  }, [phase]);

  // Keep the newest caption in view.
  useEffect(() => {
    captionsRef.current?.scrollTo({ top: captionsRef.current.scrollHeight, behavior: "smooth" });
  }, [lines]);

  // Hang up / stop speaking if the respondent leaves the page.
  useEffect(() => {
    const sim = simTokenRef;
    const vapi = vapiRef;
    const wrap = wrapTimerRef;
    return () => {
      sim.current += 1;
      if (wrap.current) clearInterval(wrap.current);
      if (typeof window !== "undefined") window.speechSynthesis?.cancel();
      void vapi.current?.stop();
    };
  }, []);

  const chooseLanguage = (next: Language) => {
    if (next === lang) return;
    setLang(next);
    if (phaseRef.current === "ended") go("ready");
    // Keep the address shareable: /interview/<slug>?lang=es
    const url = new URL(window.location.href);
    if (next === "es") url.searchParams.set("lang", "es");
    else url.searchParams.delete("lang");
    window.history.replaceState(null, "", url);
  };

  const addLine = (role: Line["role"], text: string) =>
    setLines((prev) => {
      const last = prev[prev.length - 1];
      if (last?.role === role) return [...prev.slice(0, -1), { role, text: `${last.text} ${text}` }];
      return [...prev, { role, text }];
    });

  function stopWrapTimer() {
    if (wrapTimerRef.current) clearInterval(wrapTimerRef.current);
    wrapTimerRef.current = null;
  }

  function resetSession() {
    stopWrapTimer();
    agentTalkingRef.current = false;
    quietSinceRef.current = 0;
    serverEndedRef.current = false;
    setError("");
    setLines([]);
    setElapsed(0);
    setMuted(false);
    setSpeaker(null);
    levelRef.current = 0;
  }

  /* ----------------------------- Real Vapi call ----------------------------- */

  async function startCall() {
    if (!config || !keys || !configReady) return;
    resetSession();
    setSimRun(false);
    go("connecting");

    const fail = (err: unknown) => {
      // Vapi can emit an error as the call wraps up; that is not a failure.
      if (phaseRef.current === "ended") return;
      // Vapi ending a live call from its side (silence timeout, time limit) also arrives as an
      // error ("Meeting has ended"). The interview is over, not dropped: show the thank-you.
      if (phaseRef.current === "live" && (serverEndedRef.current || /meeting has ended|ejected/i.test(JSON.stringify(err ?? "")))) {
        void end();
        return;
      }
      console.error("[EaglePulse] voice interview error:", err);
      setError(describeError(err, lang));
      setSpeaker(null);
      go("failed");
    };

    // Hang up from this side once the closing line has played: wait for the interviewer's
    // audio to go quiet (speech-end fires about 1s after it stops), with a 15s backstop.
    const hangUpAfterGoodbye = () => {
      if (wrapTimerRef.current) return;
      const heard = Date.now();
      wrapTimerRef.current = setInterval(() => {
        const now = Date.now();
        const quiet = !agentTalkingRef.current && now - quietSinceRef.current >= 600;
        if ((quiet && now - heard >= 1500) || now - heard >= 15000) void end();
      }, 250);
    };

    try {
      const { default: VapiClient } = await import("@vapi-ai/web");
      await vapiRef.current?.stop();
      const vapi = new VapiClient(keys.public_key);
      vapiRef.current = vapi;

      vapi.on("call-start", () => go("live"));
      vapi.on("call-end", () => {
        stopWrapTimer();
        setSpeaker(null);
        levelRef.current = 0;
        if (phaseRef.current !== "failed") go("ended");
      });
      vapi.on("speech-start", () => {
        agentTalkingRef.current = true;
        setSpeaker("agent");
      });
      vapi.on("speech-end", () => {
        agentTalkingRef.current = false;
        quietSinceRef.current = Date.now();
        setSpeaker(null);
      });
      vapi.on("volume-level", (v: number) => {
        agentLevelRef.current = v;
        levelRef.current = Math.max(v, levelRef.current * 0.6);
      });
      vapi.on("local-volume-level", (v: number) => {
        levelRef.current = Math.max(agentLevelRef.current, v);
      });
      vapi.on("message", (m: VapiMessage) => {
        if (m?.type === "status-update" && m.status === "ended") serverEndedRef.current = true;
        const text = m?.transcript?.trim();
        if (m?.type !== "transcript" || !text) return;
        if (m.role === "assistant" && CLOSING_WORDS.test(text)) hangUpAfterGoodbye();
        if (m.transcriptType === "final") addLine(m.role === "assistant" ? "agent" : "you", text);
      });
      vapi.on("call-start-failed", fail);
      vapi.on("error", fail);

      const call = await vapi.start(keys.assistant_id, config.assistant_overrides as StartOverrides);
      if (!call?.id) {
        if (phaseRef.current === "connecting") fail(new Error("start returned no call"));
        return;
      }
      // Lets the backend file this call under the right plan and language when the report arrives.
      void fetch(`${API_URL}/api/interview/${encodeURIComponent(config.slug)}/calls`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ call_id: call.id, language: lang }),
      }).catch(() => {});
    } catch (err) {
      fail(err);
    }
  }

  /* ------------------------------ Demo simulation ------------------------------ */

  async function speak(text: string, role: Line["role"], token: number) {
    const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
    const fallbackMs = Math.max(1600, text.split(/\s+/).length * 330);
    let pulse = 0;
    const timer = setInterval(() => {
      pulse += 1;
      levelRef.current = 0.35 + 0.5 * Math.abs(Math.sin(pulse * 1.7)) * Math.random();
    }, 90);
    try {
      if (!synth) return await sleep(fallbackMs);
      await new Promise<void>((resolve) => {
        const u = new SpeechSynthesisUtterance(text);
        u.lang = lang === "es" ? "es-US" : "en-US";
        const voices = synth.getVoices().filter((v) => v.lang.toLowerCase().startsWith(lang));
        const voice = role === "agent" ? voices[0] : voices[Math.min(voices.length - 1, 3)];
        if (voice) u.voice = voice;
        u.rate = role === "agent" ? 1.04 : 0.98;
        u.pitch = role === "agent" ? 1 : 0.9;
        const safety = setTimeout(resolve, fallbackMs + 4000);
        u.onend = u.onerror = () => {
          clearTimeout(safety);
          resolve();
        };
        if (simTokenRef.current === token) synth.speak(u);
        else resolve();
      });
    } finally {
      clearInterval(timer);
      levelRef.current = 0;
    }
  }

  async function startSimulation() {
    if (!config) return;
    resetSession();
    setSimRun(true);
    const token = ++simTokenRef.current;
    go("connecting");
    await sleep(700);
    if (simTokenRef.current !== token) return;
    go("live");
    for (const line of SIMULATION[lang][config.mode]) {
      if (simTokenRef.current !== token) return;
      setSpeaker(line.role);
      setLines((prev) => [...prev, line]);
      await speak(line.text, line.role, token);
      setSpeaker(null);
      await sleep(350);
    }
    if (simTokenRef.current === token) go("ended");
  }

  /* --------------------------------- Controls -------------------------------- */

  async function end() {
    stopWrapTimer();
    simTokenRef.current += 1;
    window.speechSynthesis?.cancel();
    // Mark the interview finished first, so anything Vapi emits while leaving isn't read as a drop.
    go("ended");
    setSpeaker(null);
    levelRef.current = 0;
    await vapiRef.current?.stop();
  }

  function toggleMute() {
    const next = !muted;
    vapiRef.current?.setMuted(next);
    setMuted(next);
  }

  const start = simulation ? startSimulation : startCall;
  const progress = Math.min(100, (elapsed / target) * 100);
  const live = phase === "live" || phase === "connecting";

  return (
    <div lang={lang} className="flex min-h-screen flex-col bg-paper text-ink">
      <header className="border-b-2 border-ink bg-card">
        <div className="mx-auto max-w-2xl px-4 py-4 text-center sm:px-6">
          <p className="font-serif text-3xl font-extrabold tracking-tight sm:text-4xl">
            The Berkshire Eagle
          </p>
          <div className="mt-2 flex items-center justify-center gap-3 border-t border-rule pt-2">
            <Kicker>EaglePulse</Kicker>
            <span className="text-rule">|</span>
            <Kicker>{t.desk}</Kicker>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
        <div className="mb-4 flex justify-end">
          <div
            role="radiogroup"
            aria-label={t.language}
            className="inline-flex items-center gap-1 rounded-full border border-rule bg-card p-1 text-sm"
          >
            <Languages className="ml-1.5 size-3.5 text-muted" aria-hidden />
            {(
              [
                ["en", "English"],
                ["es", "Español"],
              ] as const
            ).map(([code, label]) => (
              <button
                key={code}
                type="button"
                role="radio"
                aria-checked={lang === code}
                lang={code}
                disabled={live}
                onClick={() => chooseLanguage(code)}
                className={cx(
                  "rounded-full px-3 py-1 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                  lang === code ? "bg-accent text-white" : "text-muted hover:text-ink",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {simulation && phase !== "loading" && phase !== "missing" && (
          <p className="mb-4 flex items-start gap-2 rounded-md bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-950 ring-1 ring-inset ring-amber-300">
            <FlaskConical className="mt-0.5 size-3.5 shrink-0" />
            <span>
              <strong>{t.simTitle}</strong> {forced ? t.simForced : t.simBody}
            </span>
          </p>
        )}

        <Card className="overflow-hidden">
          {phase === "loading" && <Status icon={<LoaderCircle className="size-6 animate-spin" />} title={t.loading} />}

          {phase === "missing" && (
            <Status icon={<TriangleAlert className="size-6" />} title={t.missingTitle} body={t.missingBody} />
          )}

          {phase === "offline" && (
            <Status
              icon={<TriangleAlert className="size-6" />}
              title={t.offlineTitle}
              body={t.offlineBody}
              action={
                <Button variant="secondary" onClick={() => window.location.reload()} icon={<RotateCcw className="size-4" />}>
                  {t.tryAgain}
                </Button>
              }
            />
          )}

          {(phase === "ready" || phase === "failed") && config && (
            <div className="p-6 sm:p-8">
              <Kicker>{t.kicker}</Kicker>
              <h1 className="mt-2 font-serif text-3xl font-bold leading-tight tracking-tight sm:text-4xl">
                {t.title(t.topic[config.mode])}
              </h1>
              <ul className="mt-6 space-y-3 text-[15px] leading-relaxed text-ink/85">
                <Point icon={<ShieldCheck className="size-4" />}>{t.pointAi}</Point>
                <Point icon={<Clock className="size-4" />}>{t.pointTime(target)}</Point>
                <Point icon={<Mic className="size-4" />}>{t.pointRecord}</Point>
                <Point icon={<UserRound className="size-4" />}>{t.pointChoice}</Point>
              </ul>

              {phase === "failed" && error && (
                <p role="alert" className="mt-6 rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-900 ring-1 ring-inset ring-rose-200">
                  {error}
                </p>
              )}

              <Button
                className="mt-8 w-full py-3 text-base"
                onClick={start}
                disabled={!configReady}
                loading={!configReady}
                icon={<Mic className="size-5" />}
              >
                {phase === "failed" ? t.tryAgain : simulation ? t.startDemo : t.startReal}
              </Button>
              <p className="mt-2 text-center text-xs text-muted">{simulation ? t.hintDemo : t.hintReal}</p>
            </div>
          )}

          {live && (
            <div className="p-6 sm:p-8">
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-rose-700">
                  <span className={cx("size-2 rounded-full bg-rose-600", phase === "live" && "animate-pulse")} />
                  {phase === "connecting" ? t.connecting : simRun ? t.demoLive : t.onAir}
                </span>
                <span className="text-sm tabular-nums text-muted">
                  {formatDuration(elapsed)} <span className="text-muted/70">/ {formatDuration(target)}</span>
                </span>
              </div>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-rule">
                <div
                  className={cx("h-full transition-[width] duration-300", elapsed > target ? "bg-amber-500" : "bg-accent")}
                  style={{ width: `${progress}%` }}
                />
              </div>

              <Waveform levelRef={levelRef} active={phase === "live"} tone={speaker === "you" ? "ink" : "accent"} className="mt-6" />
              <p className="mt-2 text-center font-serif text-lg font-semibold" aria-live="polite">
                {phase === "connecting"
                  ? simulation
                    ? t.startingDemo
                    : t.connectingMic
                  : speaker === "agent"
                    ? t.agentSpeaking
                    : speaker === "you"
                      ? simRun
                        ? t.demoAnswering
                        : t.youSpeaking
                      : muted
                        ? t.muted
                        : t.listening}
              </p>

              <div
                ref={captionsRef}
                aria-live="polite"
                className="mt-5 max-h-64 space-y-3 overflow-y-auto rounded-md border border-rule bg-paper p-4 text-sm"
              >
                {lines.length === 0 ? (
                  <p className="text-center text-muted">{t.captionsEmpty}</p>
                ) : (
                  lines.map((l, i) => (
                    <p key={i} className={cx("leading-relaxed", l.role === "you" && "text-right")}>
                      <span className="block text-[11px] font-semibold uppercase tracking-wider text-muted">
                        {l.role === "agent" ? t.roleAgent : simRun ? t.roleDemo : t.roleYou}
                      </span>
                      {l.text}
                    </p>
                  ))
                )}
              </div>

              <div className={cx("mt-6 grid gap-3", simRun ? "grid-cols-1" : "grid-cols-2")}>
                {!simRun && (
                  <Button
                    variant="secondary"
                    onClick={toggleMute}
                    aria-pressed={muted}
                    disabled={phase !== "live"}
                    icon={muted ? <MicOff className="size-4" /> : <Mic className="size-4" />}
                  >
                    {muted ? t.unmute : t.mute}
                  </Button>
                )}
                <Button onClick={end} className="bg-rose-700 hover:brightness-110" icon={<PhoneOff className="size-4" />}>
                  {t.end}
                </Button>
              </div>
            </div>
          )}

          {phase === "ended" && (
            <Status
              icon={<CircleCheck className="size-6 text-emerald-600" />}
              title={simRun ? t.demoDoneTitle : t.thanksTitle}
              body={simRun ? t.demoDoneBody : t.thanksBody}
              action={
                simRun ? (
                  <Button variant="secondary" onClick={startSimulation} icon={<RotateCcw className="size-4" />}>
                    {t.replay}
                  </Button>
                ) : undefined
              }
            />
          )}
        </Card>

        <p className="mt-6 text-center text-xs leading-relaxed text-muted">{t.crisis}</p>
      </main>
    </div>
  );
}

function Point({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="mt-1 shrink-0 text-accent">{icon}</span>
      <span>{children}</span>
    </li>
  );
}

function Status({
  icon,
  title,
  body,
  action,
}: {
  icon: ReactNode;
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center sm:px-10">
      <div className="text-muted">{icon}</div>
      <h1 className="mt-3 font-serif text-2xl font-bold">{title}</h1>
      {body && <p className="mt-2 max-w-md text-sm leading-relaxed text-ink/75">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
