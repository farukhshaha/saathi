import { useEffect, useRef, useState } from "preact/hooks";
import { DESTINATIONS, DEST_BY_ID, STOPS } from "../data";
import { pickLoc, t } from "../i18n";
import { getLiveToken, type LocateResponse } from "../lib/api";
import { recordAudioClip, speak, vibrate } from "../lib/speech";
import type { Destination, Lang, UserPrefs } from "../types/transit";
import { IconFamily, IconHome, IconHospital, IconMic, IconPhone } from "../components/Icons";

export function AskScreen({
  prefs,
  online,
  geminiActive,
  busy,
  askError,
  userLocation,
  useLiveGps,
  gpsStatus,
  gpsUpdatedAt,
  onUseLiveGps,
  onManualOrigin,
  onSetLang,
  onQuickDestination,
  onSubmitQuery,
  onRunAajiDemo,
  onOpenFamily,
}: {
  prefs: UserPrefs;
  online: boolean;
  geminiActive: boolean | null;
  busy: boolean;
  askError: string | null;
  userLocation: LocateResponse | null;
  useLiveGps: boolean;
  gpsStatus: "checking" | "live" | "manual" | "denied";
  gpsUpdatedAt: number | null;
  onUseLiveGps: () => void;
  onManualOrigin: (stopId: string) => void;
  onSetLang: (lang: Lang) => void;
  onQuickDestination: (dest: Destination) => void;
  onSubmitQuery: (args: { text?: string; audioBase64?: string; audioMimeType?: string }) => void;
  onRunAajiDemo: () => void;
  onOpenFamily: () => void;
}) {
  const [text, setText] = useState("");
  const [recording, setRecording] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [showManualStop, setShowManualStop] = useState(false);
  const [liveState, setLiveState] = useState<"idle" | "connecting" | "live" | "error">("idle");
  const [liveNote, setLiveNote] = useState<string | null>(null);
  const recorderRef = useRef<Awaited<ReturnType<typeof recordAudioClip>> | null>(null);
  const liveCleanupRef = useRef<(() => void) | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      recorderRef.current?.cancel();
      liveCleanupRef.current?.();
    };
  }, []);

  const toggleMic = async () => {
    setMicError(null);
    if (recording && recorderRef.current) {
      setRecording(false);
      const clip = await recorderRef.current.stop();
      recorderRef.current = null;
      if (clip) {
        vibrate(50);
        onSubmitQuery({ audioBase64: clip.base64, audioMimeType: clip.mimeType });
      }
      return;
    }

    try {
      const rec = await recordAudioClip();
      recorderRef.current = rec;
      setRecording(true);
      vibrate(40);
    } catch {
      setMicError(
        prefs.lang === "mr"
          ? "मायक्रोफोन परवानगी नाही. खाली ठिकाण निवडा किंवा लिहा."
          : prefs.lang === "hi"
            ? "माइक्रोफ़ोन अनुमति नहीं मिली। नीचे जगह चुनें या लिखें।"
            : "Microphone unavailable. Tap a shortcut or type below."
      );
    }
  };

  const stopLiveCall = () => {
    if (liveCleanupRef.current) {
      liveCleanupRef.current();
      liveCleanupRef.current = null;
    }
    setLiveState("idle");
    setLiveNote(null);
  };

  const startLiveCall = async () => {
    if (liveState === "live" || liveState === "connecting") {
      stopLiveCall();
      return;
    }
    setLiveState("connecting");
    setLiveNote(null);
    let mediaStream: MediaStream | null = null;
    try {
      const { interactionId, authToken } = await getLiveToken({
        lang: prefs.lang,
        profile: prefs.profile,
      });
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const { GoogleGenAI, InteractionWebRTCTransport } = await import("@google/genai");
      const clientAi = new GoogleGenAI({ apiKey: authToken, apiVersion: "v1beta" });
      const transport = new InteractionWebRTCTransport({
        mediaStream,
        audioElement: audioElRef.current ?? undefined,
      });
      const session = await (clientAi.interactions as unknown as {
        connect: (
          id: string,
          opts: { transport: unknown; api_version: string },
          cfg: { timeout_ms: number }
        ) => Promise<{ close?: () => void; detach?: () => void }>;
      }).connect(interactionId, { transport, api_version: "v1beta" }, { timeout_ms: 25000 });

      liveCleanupRef.current = () => {
        try {
          session.close?.();
        } catch {
          session.detach?.();
        }
        mediaStream?.getTracks().forEach((tr) => tr.stop());
      };
      setLiveState("live");
      speak(
        prefs.lang === "mr"
          ? "लाईव्ह कॉल सुरू झाला. तुम्हाला कुठे जायचे आहे?"
          : prefs.lang === "hi"
            ? "लाइव कॉल शुरू हुई। आप कहाँ जाना चाहते हैं?"
            : "Live call connected. Where would you like to go?",
        prefs.lang,
        false
      );
    } catch (err) {
      mediaStream?.getTracks().forEach((tr) => tr.stop());
      setLiveState("error");
      setLiveNote(
        err instanceof Error && err.message.includes("not configured")
          ? "Add GEMINI_API_KEY in .env to enable Gemini Live 1 WebRTC call."
          : "Live call unavailable right now — use the mic button or shortcuts above."
      );
    }
  };

  const homeDest = DEST_BY_ID["dest-home"];
  const hospitalDest = DEST_BY_ID["dest-ghati"];

  return (
    <main class="screen">
      {!online ? (
        <div class="status-banner status-offline" role="status">
          <span>{t(prefs.lang, "offlineBanner")}</span>
        </div>
      ) : geminiActive === false ? (
        <div class="status-banner status-info" role="status" style={{ fontSize: "0.84rem" }}>
          <span>
            Local mode ready · Add <code>GEMINI_API_KEY</code> in <code>.env</code> for Gemini 3.8 Flash, Live 1 &amp; natural Indian voice TTS.
          </span>
        </div>
      ) : geminiActive === true ? (
        <div class="status-banner" role="status" style={{ background: "var(--accent-bg)", borderColor: "var(--accent)", color: "var(--accent)", fontSize: "0.84rem" }}>
          <span>Gemini 3.8 Flash · Live 1 · Natural Indian Voice Active</span>
        </div>
      ) : null}

      {/* Language Toggle */}
      <div class="lang-row" role="group" aria-label="Language">
        {(["mr", "hi", "en"] as Lang[]).map((code) => (
          <button
            key={code}
            type="button"
            class={`pill-btn ${prefs.lang === code ? "active" : ""}`}
            aria-pressed={prefs.lang === code}
            onClick={() => onSetLang(code)}
          >
            {code === "mr" ? "मराठी" : code === "hi" ? "हिंदी" : "English"}
          </button>
        ))}
      </div>

      {/* Big Mic Hero */}
      <section class="card mic-hero">
        <h2 class="heading-lg">{t(prefs.lang, "askPrompt")}</h2>
        <button
          type="button"
          class={`mic-btn ${recording ? "recording" : ""}`}
          aria-label={recording ? t(prefs.lang, "micListening") : t(prefs.lang, "micTap")}
          aria-pressed={recording}
          disabled={busy}
          onClick={toggleMic}
        >
          <IconMic size={52} />
        </button>
        <p class="muted" style={{ fontWeight: 700, color: recording ? "var(--danger)" : "var(--ink)" }}>
          {busy
            ? t(prefs.lang, "micProcessing")
            : recording
              ? t(prefs.lang, "micListening")
              : t(prefs.lang, "micTap")}
        </p>
        <p class="muted" style={{ fontSize: "0.86rem" }}>
          {t(prefs.lang, "micHint")}
        </p>
        {(micError || askError) && (
          <div class="status-banner status-safety" style={{ width: "100%", textAlign: "left" }} role="alert">
            {micError ?? askError}
          </div>
        )}
      </section>

      {/* Starting From: ALWAYS My Live Location (auto-checked every 15s) unless user taps "Wrong? Change" */}
      <section class="card" style={{ padding: "12px 14px" }}>
        <div class="row-between" style={{ gap: "8px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
            <span class={`live-gps-dot ${useLiveGps ? "" : "manual"}`} aria-hidden="true" />
            <div style={{ minWidth: 0 }}>
              <div class="section-label" style={{ fontSize: "0.76rem" }}>
                {useLiveGps
                  ? prefs.lang === "mr"
                    ? "माझे लाईव्ह स्थान (दर १५ सेकंदांनी अपडेट)"
                    : prefs.lang === "hi"
                      ? "मेरी लाइव लोकेशन (हर 15 सेकंड में अपडेट)"
                      : "My Live Location (auto every 15s)"
                  : t(prefs.lang, "fromStop")}
              </div>
              <div style={{ fontWeight: 700, fontSize: "0.95rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {useLiveGps
                  ? userLocation?.placeLabel ??
                    (gpsStatus === "denied"
                      ? "GPS blocked — tap Wrong? Change"
                      : gpsStatus === "checking"
                        ? "Detecting live GPS location…"
                        : "Live GPS active")
                  : pickLoc(STOPS.find((s) => s.id === prefs.originStopId)?.name ?? STOPS[0]!.name, prefs.lang)}
              </div>
            </div>
          </div>
          <button
            type="button"
            class="pill-btn"
            style={{ minHeight: "36px", padding: "4px 10px", fontSize: "0.76rem", whiteSpace: "nowrap" }}
            onClick={() => setShowManualStop((v) => !v)}
          >
            {showManualStop
              ? "Done"
              : prefs.lang === "mr"
                ? "चुकीचे? बदला"
                : prefs.lang === "hi"
                  ? "गलत? बदलें"
                  : "Wrong? Change"}
          </button>
        </div>

        {useLiveGps && gpsUpdatedAt && (
          <p class="muted" style={{ fontSize: "0.74rem", marginTop: "6px" }}>
            {userLocation?.nearestStop
              ? `Nearest stop: ${pickLoc(userLocation.nearestStop.name, prefs.lang)} (${userLocation.nearestStop.distanceM} m, ${userLocation.nearestStop.direction})`
              : "Auto-reroutes if you move > 120 m"}
          </p>
        )}

        {showManualStop && (
          <div style={{ marginTop: "10px", display: "flex", flexDirection: "column", gap: "8px" }}>
            <select
              id="origin-stop-select"
              class="input"
              aria-label={t(prefs.lang, "fromStop")}
              value={prefs.originStopId}
              onChange={(e) => {
                onManualOrigin((e.target as HTMLSelectElement).value);
                setShowManualStop(false);
              }}
            >
              {STOPS.map((s) => (
                <option key={s.id} value={s.id}>
                  {pickLoc(s.name, prefs.lang)}
                </option>
              ))}
            </select>
            <button
              type="button"
              class="btn btn-accent"
              style={{ minHeight: "42px", fontSize: "0.86rem" }}
              onClick={() => {
                onUseLiveGps();
                setShowManualStop(false);
              }}
            >
              Use My Live GPS Again
            </button>
          </div>
        )}

        {userLocation?.exitGuidance && !showManualStop && (
          <p style={{ margin: "8px 0 0", fontSize: "0.82rem", background: "var(--surface-muted)", padding: "8px 10px", borderRadius: "10px" }}>
            {userLocation.exitGuidance}
          </p>
        )}
      </section>

      {/* Text Fallback */}
      <form
        class="text-ask-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) onSubmitQuery({ text: text.trim() });
        }}
      >
        <label for="dest-text" class="hidden-slot" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>
          {t(prefs.lang, "orType")}
        </label>
        <input
          id="dest-text"
          class="input"
          type="text"
          value={text}
          placeholder={t(prefs.lang, "typePlaceholder")}
          onInput={(e) => setText((e.target as HTMLInputElement).value)}
        />
        <button type="submit" class="btn btn-primary" disabled={busy || !text.trim()}>
          {t(prefs.lang, "goSearch")}
        </button>
      </form>

      {/* 4 Big Shortcuts */}
      <section class="grid-2" aria-label="Quick shortcuts">
        <button
          type="button"
          class="shortcut-card"
          onClick={() => homeDest && onQuickDestination(homeDest)}
        >
          <IconHome size={30} />
          <span>{t(prefs.lang, "shortcutHome")}</span>
        </button>
        <button
          type="button"
          class="shortcut-card"
          onClick={() => hospitalDest && onQuickDestination(hospitalDest)}
        >
          <IconHospital size={30} />
          <span>{t(prefs.lang, "shortcutHospital")}</span>
        </button>
        <button type="button" class="shortcut-card" onClick={onOpenFamily}>
          <IconFamily size={30} />
          <span>{t(prefs.lang, "shortcutFamily")}</span>
        </button>
        <a href="tel:112" class="shortcut-card sos" role="button">
          <IconPhone size={30} />
          <span>{t(prefs.lang, "shortcutSos")}</span>
        </a>
      </section>

      {/* Popular City Landmarks (1-tap, zero typing needed) */}
      <section aria-label="Popular places">
        <p class="section-label" style={{ marginBottom: "8px" }}>
          {prefs.lang === "mr" ? "लोकप्रिय ठिकाणे" : prefs.lang === "hi" ? "लोकप्रिय जगहें" : "Popular places"}
        </p>
        <div class="wrap-row">
          {DESTINATIONS.filter((d) => !d.shortcut).slice(0, 6).map((d) => (
            <button
              key={d.id}
              type="button"
              class="pill-btn"
              onClick={() => onQuickDestination(d)}
            >
              {pickLoc(d.name, prefs.lang)}
            </button>
          ))}
        </div>
      </section>

      {/* One-tap Aaji Demo Preset for Stage */}
      <button type="button" class="btn btn-warn btn-block" onClick={onRunAajiDemo}>
        <span>
          {prefs.lang === "mr"
            ? "डेमो पहा: आजी → घाटी रुग्णालय"
            : prefs.lang === "hi"
              ? "डेमो देखें: आजी → घाटी अस्पताल"
              : "Try Aaji Demo: Senior → Ghati Hospital"}
        </span>
      </button>

      {/* Optional Phase 5: Gemini Live 1 WebRTC */}
      {online && (
        <section class="card" style={{ padding: "12px 14px" }}>
          <audio ref={audioElRef} autoplay style={{ display: "none" }} />
          <button
            type="button"
            class={`btn btn-block ${liveState === "live" ? "btn-danger" : ""}`}
            onClick={startLiveCall}
          >
            <IconMic size={20} />
            <span>
              {liveState === "live"
                ? t(prefs.lang, "liveCallStop")
                : liveState === "connecting"
                  ? "Connecting…"
                  : t(prefs.lang, "liveCallBtn")}
            </span>
          </button>
          {liveNote && (
            <p class="muted" style={{ fontSize: "0.82rem", marginTop: "8px" }}>
              {liveNote}
            </p>
          )}
        </section>
      )}
    </main>
  );
}
