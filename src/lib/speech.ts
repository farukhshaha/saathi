import type { Lang } from "../types/transit";
import { synthesizeSpeech } from "./api";
import { getCachedAudio, setCachedAudio } from "./offlineDb";

const LANG_LOCALE: Record<Lang, string> = {
  mr: "mr-IN",
  hi: "hi-IN",
  en: "en-IN",
};

let currentAudio: HTMLAudioElement | null = null;
let currentObjectUrl: string | null = null;
let speakGeneration = 0;

function cleanupAudioElement() {
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.src = "";
    } catch {
      // ignore
    }
    currentAudio = null;
  }
  if (currentObjectUrl) {
    URL.revokeObjectURL(currentObjectUrl);
    currentObjectUrl = null;
  }
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || "audio/wav" });
}

function playBlob(blob: Blob, genId: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (genId !== speakGeneration) {
      resolve();
      return;
    }
    cleanupAudioElement();
    const url = URL.createObjectURL(blob);
    currentObjectUrl = url;
    const audio = new Audio(url);
    currentAudio = audio;
    audio.onended = () => {
      cleanupAudioElement();
      resolve();
    };
    audio.onerror = () => {
      cleanupAudioElement();
      reject(new Error("Audio playback failed"));
    };
    audio.play().catch((err) => {
      cleanupAudioElement();
      reject(err);
    });
  });
}

function browserFallbackSpeak(text: string, lang: Lang): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = LANG_LOCALE[lang];
    utter.rate = 0.92;
    const voices = window.speechSynthesis.getVoices();
    const prefix = lang === "mr" ? "mr" : lang === "hi" ? "hi" : "en";
    // Prefer natural/Google Indian voice if device has one installed
    const best =
      voices.find(
        (v) =>
          v.lang.toLowerCase().startsWith(prefix) &&
          /natural|neural|google|india/i.test(v.name)
      ) ??
      voices.find((v) => v.lang.toLowerCase().startsWith(prefix)) ??
      voices.find((v) => v.lang.toLowerCase() === "en-in");
    if (best) utter.voice = best;
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore speech failures silently
  }
}

async function fetchOrLoadAudio(
  text: string,
  lang: Lang,
  voice?: string
): Promise<{ audioBase64: string; mimeType: string } | null> {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const v =
    voice ||
    (lang === "mr"
      ? "mr-in-assistant-1"
      : lang === "hi"
        ? "hi-in-assistant-1"
        : "en-in-assistant-1");
  const cacheKey = `${lang}|${v}|${trimmed.slice(0, 400)}`;

  // 1. Offline IndexedDB cache first (instant human voice even in Airplane Mode!)
  const local = await getCachedAudio(cacheKey);
  if (local?.audioBase64) return local;

  // 2. Gemini 3.8 Flash-Lite TTS (natural human Indian Marathi/Hindi/English voice!)
  try {
    if (typeof navigator !== "undefined" && !navigator.onLine) return null;
    const res = await synthesizeSpeech({ text: trimmed, lang, voice: v });
    if (res.mode === "gemini" && res.audioBase64) {
      const mimeType = res.mimeType || "audio/wav";
      void setCachedAudio(cacheKey, res.audioBase64, mimeType);
      return { audioBase64: res.audioBase64, mimeType };
    }
  } catch {
    // graceful fallback below
  }
  return null;
}

/**
 * Prefetch audio into IndexedDB in the background so the next step speaks instantaneously.
 */
export function prefetchSpeech(text: string, lang: Lang, voice?: string): void {
  if (!text.trim()) return;
  void fetchOrLoadAudio(text, lang, voice);
}

/**
 * Speaks text using natural human Indian voice (Gemini 3.8 Flash-Lite TTS + IndexedDB offline cache),
 * falling back seamlessly to device speechSynthesis if offline & uncached or without GEMINI_API_KEY.
 */
export function speak(
  text: string,
  lang: Lang,
  enabled = true,
  voice?: string
): void {
  if (!enabled || !text.trim() || typeof window === "undefined") return;
  const genId = ++speakGeneration;
  stopPlaybackOnly();

  void (async () => {
    const audio = await fetchOrLoadAudio(text, lang, voice);
    if (genId !== speakGeneration) return;
    if (audio) {
      try {
        await playBlob(base64ToBlob(audio.audioBase64, audio.mimeType), genId);
        return;
      } catch {
        // fallback if autoplay policy or decode fails
      }
    }
    if (genId === speakGeneration) {
      browserFallbackSpeak(text, lang);
    }
  })();
}

function stopPlaybackOnly(): void {
  cleanupAudioElement();
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

export function stopSpeaking(): void {
  speakGeneration++;
  stopPlaybackOnly();
}

export function vibrate(pattern: number | number[] = 80): void {
  try {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      navigator.vibrate(pattern);
    }
  } catch {
    // Android-only best effort
  }
}

export function isLiveSpeechSupported(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as {
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  };
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

/**
 * Starts real-time browser speech recognition (Marathi mr-IN, Hindi hi-IN, English en-IN)
 * so the user sees their spoken words IMMEDIATELY and submits automatically when done.
 */
export function startLiveSpeechRecognition(args: {
  lang: Lang;
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (msg: string) => void;
  onEnd: () => void;
}): { stop: () => void } | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => {
      lang: string;
      interimResults: boolean;
      maxAlternatives: number;
      continuous: boolean;
      onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
      onerror: ((ev: { error: string }) => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    };
    webkitSpeechRecognition?: new () => {
      lang: string;
      interimResults: boolean;
      maxAlternatives: number;
      continuous: boolean;
      onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
      onerror: ((ev: { error: string }) => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    };
  };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) return null;

  const rec = new Ctor();
  rec.lang = LANG_LOCALE[args.lang];
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  rec.continuous = false;

  let gotFinal = false;
  let latestText = "";

  rec.onresult = (ev) => {
    let combined = "";
    let hasFinal = false;
    for (let i = 0; i < ev.results.length; i++) {
      const r = ev.results[i];
      if (!r) continue;
      combined += r[0]?.transcript ?? "";
      if (r.isFinal) hasFinal = true;
    }
    latestText = combined.trim();
    if (hasFinal && latestText) {
      gotFinal = true;
      args.onFinal(latestText);
    } else if (latestText) {
      args.onInterim(latestText);
    }
  };

  rec.onerror = (ev) => {
    if (ev.error === "no-speech") {
      args.onError("no-speech");
    } else if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
      args.onError("not-allowed");
    } else {
      args.onError(ev.error || "speech-error");
    }
  };

  rec.onend = () => {
    if (!gotFinal && latestText) {
      gotFinal = true;
      args.onFinal(latestText);
    }
    args.onEnd();
  };

  try {
    rec.start();
    return {
      stop: () => {
        try {
          rec.stop();
        } catch {
          // ignore
        }
      },
    };
  } catch {
    return null;
  }
}

export async function recordAudioClip(): Promise<{
  stop: () => Promise<{ base64: string; mimeType: string } | null>;
  cancel: () => void;
}> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
    ? "audio/webm;codecs=opus"
    : MediaRecorder.isTypeSupported("audio/webm")
      ? "audio/webm"
      : "audio/mp4";

  const recorder = new MediaRecorder(stream, { mimeType });
  const chunks: BlobPart[] = [];

  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };
  recorder.start();

  const cleanup = () => {
    stream.getTracks().forEach((t) => t.stop());
  };

  return {
    stop: () =>
      new Promise((resolve) => {
        recorder.onstop = () => {
          cleanup();
          const blob = new Blob(chunks, { type: mimeType });
          if (blob.size < 200) {
            resolve(null);
            return;
          }
          const reader = new FileReader();
          reader.onloadend = () => {
            const str = String(reader.result ?? "");
            const idx = str.indexOf(",");
            resolve({
              base64: idx >= 0 ? str.slice(idx + 1) : str,
              mimeType,
            });
          };
          reader.readAsDataURL(blob);
        };
        if (recorder.state !== "inactive") recorder.stop();
        else {
          cleanup();
          resolve(null);
        }
      }),
    cancel: () => {
      if (recorder.state !== "inactive") recorder.stop();
      cleanup();
    },
  };
}
