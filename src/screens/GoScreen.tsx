import { lazy, Suspense } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
import { STOP_BY_ID } from "../data";
import { pickLoc, t } from "../i18n";
import { haversineMeters } from "../lib/geo";
import { prefetchSpeech, speak, vibrate } from "../lib/speech";
import type { JourneyOption, Lang } from "../types/transit";
import { IconAlert, IconCamera, IconCard, IconCheck, IconPhone, IconRefresh, IconVolume } from "../components/Icons";

const LiveStreetMap = lazy(() => import("../components/LiveStreetMap"));

const ARRIVE_RADIUS_M = 65;

/**
 * Fullscreen Google Maps-style Live Navigation screen:
 * - Floating dark-green top navigation banner (current step + live distance left)
 * - Full interactive OpenStreetMap filling the center viewport
 * - Compact floating bottom action sheet (auto-advances when physically within 65 m)
 */
export function GoScreen({
  option,
  stepIndex,
  userCoords,
  lang,
  voiceEnabled,
  preferredVoice,
  replanned,
  onStepChange,
  onOpenCamera,
  onOpenDriverCard,
  onMissedBus,
  onArrived,
}: {
  option: JourneyOption;
  stepIndex: number;
  userCoords?: { lat: number; lng: number } | null;
  lang: Lang;
  voiceEnabled: boolean;
  preferredVoice: string;
  replanned: boolean;
  onStepChange: (nextIdx: number) => void;
  onOpenCamera: (mode: "arrow" | "bus") => void;
  onOpenDriverCard: () => void;
  onMissedBus: () => void;
  onArrived: () => void;
}) {
  const step = option.steps[stepIndex] ?? option.steps[0];
  const [showSteps, setShowSteps] = useState(false);
  const autoAdvancedForRef = useRef<string | null>(null);
  const total = option.steps.length;
  const pct = total > 0 ? Math.round(((stepIndex + 1) / total) * 100) : 0;

  const stepTargetStop = step?.stopId ? STOP_BY_ID[step.stopId] : undefined;
  const liveDistToStepM =
    userCoords && stepTargetStop?.lat != null && stepTargetStop?.lng != null
      ? Math.round(haversineMeters(userCoords.lat, userCoords.lng, stepTargetStop.lat, stepTargetStop.lng))
      : null;

  useEffect(() => {
    if (!step || liveDistToStepM === null) return;
    if (
      liveDistToStepM <= ARRIVE_RADIUS_M &&
      stepIndex < total - 1 &&
      (step.kind === "walk" || step.kind === "transfer") &&
      autoAdvancedForRef.current !== step.id
    ) {
      autoAdvancedForRef.current = step.id;
      vibrate([120, 60, 120]);
      speak(
        lang === "mr"
          ? `तुम्ही ${stepTargetStop?.name.mr ?? "पुढील थांब्यावर"} पोहोचलात! पुढील पायरीवर जात आहे.`
          : lang === "hi"
            ? `आप ${stepTargetStop?.name.hi ?? "अगले स्टॉप"} पर पहुँच गए! अगले कदम पर जा रहे हैं।`
            : `You reached ${stepTargetStop?.name.en ?? "this stop"}! Moving to the next step.`,
        lang,
        voiceEnabled,
        preferredVoice
      );
      onStepChange(stepIndex + 1);
    }
  }, [liveDistToStepM, stepIndex, step?.id]);

  useEffect(() => {
    if (!step) return;
    const text = pickLoc(step.instruction, lang);
    const full = step.showTrafficWarning ? `${text} ${t(lang, "trafficWarn")}` : text;
    speak(full, lang, voiceEnabled, preferredVoice);
    vibrate(60);
    const nextStep = option.steps[stepIndex + 1];
    if (nextStep) {
      const nextText = pickLoc(nextStep.instruction, lang);
      prefetchSpeech(nextText, lang, preferredVoice);
    }
  }, [stepIndex, option.id, lang, voiceEnabled, preferredVoice]);

  if (!step) return null;
  const text = pickLoc(step.instruction, lang);
  const isLast = stepIndex >= total - 1;

  return (
    <main
      class="screen-no-nav"
      style={{
        display: "flex",
        flexDirection: "column",
        minHeight: "calc(100dvh - var(--header-h) - var(--safe-top))",
        background: "#0f172a",
        position: "relative",
      }}
    >
      {/* Google Maps-style Floating Green Top Navigation Card */}
      <div
        style={{
          background: "#0b5e20",
          color: "#ffffff",
          padding: "12px 14px",
          borderBottomLeftRadius: "18px",
          borderBottomRightRadius: "18px",
          boxShadow: "0 4px 14px rgba(0,0,0,0.28)",
          zIndex: 10,
        }}
      >
        <div class="row-between" style={{ marginBottom: "6px" }}>
          <span style={{ fontSize: "0.78rem", fontWeight: 700, opacity: 0.9 }}>
            {t(lang, "stepOf", { i: stepIndex + 1, n: total })} · {option.modeSummary}
          </span>
          {liveDistToStepM !== null && (
            <span
              class="tabular"
              style={{
                background: "rgba(255,255,255,0.2)",
                padding: "2px 8px",
                borderRadius: "999px",
                fontSize: "0.82rem",
                fontWeight: 800,
              }}
            >
              {liveDistToStepM >= 1000
                ? `${(liveDistToStepM / 1000).toFixed(2)} km`
                : `${liveDistToStepM} m`}
            </span>
          )}
        </div>
        <h2 style={{ margin: 0, fontSize: "1.18rem", lineHeight: 1.3, fontWeight: 800 }}>
          {text}
        </h2>
        <div class="progress-track" style={{ marginTop: "8px", height: "6px", background: "rgba(255,255,255,0.25)", border: 0 }}>
          <div class="progress-fill" style={{ width: `${pct}%`, background: "#4ade80" }} />
        </div>
        {replanned && (
          <div style={{ marginTop: "6px", fontSize: "0.8rem", fontWeight: 700, color: "#fef08a" }}>
            {t(lang, "replannedNotice")}
          </div>
        )}
      </div>

      {/* FULLSCREEN Interactive Live OpenStreetMap (takes all remaining height!) */}
      <div style={{ flex: 1, padding: "8px", display: "flex", flexDirection: "column" }}>
        <Suspense fallback={<div class="card" style={{ flex: 1 }}>Loading live navigation map…</div>}>
          <LiveStreetMap
            originStopId={option.originStopId}
            destinationStopId={step.stopId ?? option.destinationStopId}
            userCoords={userCoords ?? null}
            routeMode={step.kind === "walk" ? "foot" : option.routeId ? "foot" : "driving"}
            height={360}
            lang={lang}
          />
        </Suspense>
      </div>

      {/* Traffic safety banner */}
      {step.showTrafficWarning && (
        <div
          class="status-banner status-safety"
          style={{ margin: "0 8px 8px", padding: "8px 12px", fontSize: "0.84rem" }}
          role="alert"
        >
          <IconAlert size={18} />
          <span>{t(lang, "trafficWarn")}</span>
        </div>
      )}

      {/* Floating Bottom Navigation Action Sheet */}
      <section
        style={{
          background: "var(--surface)",
          borderTopLeftRadius: "20px",
          borderTopRightRadius: "20px",
          padding: "12px 12px calc(14px + var(--safe-bottom))",
          boxShadow: "0 -4px 20px rgba(0,0,0,0.18)",
          display: "flex",
          flexDirection: "column",
          gap: "8px",
        }}
      >
        <div class="grid-2">
          <button
            type="button"
            class="btn"
            style={{ minHeight: "48px" }}
            disabled={stepIndex <= 0}
            onClick={() => onStepChange(Math.max(0, stepIndex - 1))}
          >
            {t(lang, "prevStep")}
          </button>
          {isLast ? (
            <button type="button" class="btn btn-accent" style={{ minHeight: "48px" }} onClick={onArrived}>
              <IconCheck size={20} />
              <span>{t(lang, "arrivedBtn")}</span>
            </button>
          ) : (
            <button
              type="button"
              class="btn btn-primary"
              style={{ minHeight: "48px" }}
              onClick={() => onStepChange(Math.min(total - 1, stepIndex + 1))}
            >
              {lang === "mr" ? "पुढे जा →" : lang === "hi" ? "आगे जाएँ →" : "I reached here →"}
            </button>
          )}
        </div>

        <div class="grid-3">
          <button type="button" class="btn" style={{ minHeight: "46px", padding: "6px", fontSize: "0.8rem" }} onClick={() => speak(text, lang, true, preferredVoice)}>
            <IconVolume size={18} />
            <span>{t(lang, "repeat")}</span>
          </button>
          <button type="button" class="btn" style={{ minHeight: "46px", padding: "6px", fontSize: "0.8rem" }} onClick={() => onOpenCamera("bus")}>
            <IconCamera size={18} />
            <span>Check Bus</span>
          </button>
          <button type="button" class="btn" style={{ minHeight: "46px", padding: "6px", fontSize: "0.8rem" }} onClick={onOpenDriverCard}>
            <IconCard size={18} />
            <span>Driver Card</span>
          </button>
        </div>

        <div class="grid-3">
          <button type="button" class="btn btn-warn" style={{ minHeight: "44px", padding: "6px", fontSize: "0.78rem" }} onClick={onMissedBus}>
            <IconRefresh size={16} />
            <span>{t(lang, "missedBus")}</span>
          </button>
          <button type="button" class="btn" style={{ minHeight: "44px", padding: "6px", fontSize: "0.78rem" }} onClick={() => setShowSteps((v) => !v)}>
            {showSteps ? "Hide steps" : `Steps (${total})`}
          </button>
          <a href="tel:112" class="btn btn-danger" style={{ minHeight: "44px", padding: "6px", fontSize: "0.78rem" }} role="button">
            <IconPhone size={16} />
            <span>112</span>
          </a>
        </div>

        {showSteps && (
          <div style={{ display: "flex", flexDirection: "column", gap: "6px", maxHeight: "180px", overflowY: "auto", marginTop: "4px" }}>
            {option.steps.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  onStepChange(idx);
                  setShowSteps(false);
                }}
                style={{
                  textAlign: "left",
                  border: "1.5px solid",
                  borderColor: idx === stepIndex ? "var(--primary)" : "var(--border)",
                  background: idx === stepIndex ? "var(--surface-muted)" : "transparent",
                  borderRadius: "10px",
                  padding: "7px 10px",
                  fontSize: "0.82rem",
                  fontWeight: idx === stepIndex ? 800 : 500,
                }}
              >
                {idx < stepIndex ? "✓ " : idx === stepIndex ? "● " : `${idx + 1}. `}
                {pickLoc(s.instruction, lang)}
              </button>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
