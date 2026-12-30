import { lazy, Suspense } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
import { STOP_BY_ID } from "../data";
import { pickLoc, t } from "../i18n";
import { haversineMeters } from "../lib/geo";
import { prefetchSpeech, speak, vibrate } from "../lib/speech";
import type { JourneyOption, Lang } from "../types/transit";
import { IconAlert, IconCamera, IconCard, IconCheck, IconMap, IconPhone, IconRefresh, IconVolume } from "../components/Icons";

const LiveStreetMap = lazy(() => import("../components/LiveStreetMap"));

const ARRIVE_RADIUS_M = 65;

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
  const [showMap, setShowMap] = useState(false);
  const autoAdvancedForRef = useRef<string | null>(null);
  const total = option.steps.length;
  const pct = total > 0 ? Math.round(((stepIndex + 1) / total) * 100) : 0;

  // Live GPS distance lock: STAY on the current step until the user reaches this step's stop!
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
    // Prefetch next step audio so advancing feels instant
    const nextStep = option.steps[stepIndex + 1];
    if (nextStep) {
      const nextText = pickLoc(nextStep.instruction, lang);
      const nextFull = nextStep.showTrafficWarning
        ? `${nextText} ${t(lang, "trafficWarn")}`
        : nextText;
      prefetchSpeech(nextFull, lang, preferredVoice);
    }
  }, [stepIndex, option.id, lang, voiceEnabled, preferredVoice]);

  if (!step) return null;
  const text = pickLoc(step.instruction, lang);
  const isLast = stepIndex >= total - 1;

  return (
    <main class="screen">
      {replanned && (
        <div class="status-banner status-info" role="status">
          <IconRefresh size={20} />
          <span>{t(lang, "replannedNotice")}</span>
        </div>
      )}

      <div>
        <div class="row-between" style={{ marginBottom: "6px" }}>
          <span class="section-label">
            {t(lang, "stepOf", { i: stepIndex + 1, n: total })}
          </span>
          <span class="badge badge-reported">{option.modeSummary}</span>
        </div>
        <div class="progress-track" aria-hidden="true">
          <div class="progress-fill" style={{ width: `${pct}%` }} />
        </div>
      </div>

      {/* Single Clear Instruction Card + Live GPS Distance Lock */}
      <section class="card card-highlight" style={{ padding: "24px 18px" }}>
        <h2 class="heading-lg" style={{ fontSize: "1.55rem", lineHeight: 1.38 }}>
          {text}
        </h2>
        {liveDistToStepM !== null && (
          <div class="status-banner status-info tabular" style={{ marginTop: "12px", fontSize: "0.86rem" }}>
            <span>
              {liveDistToStepM <= ARRIVE_RADIUS_M
                ? `Arrived near ${stepTargetStop ? pickLoc(stepTargetStop.name, lang) : "stop"} (${liveDistToStepM} m)`
                : `${liveDistToStepM >= 1000 ? `${(liveDistToStepM / 1000).toFixed(2)} km` : `${liveDistToStepM} m`} left to ${stepTargetStop ? pickLoc(stepTargetStop.name, lang) : "next point"} — stays on this step until you reach`}
            </span>
          </div>
        )}
        {step.showTrafficWarning && (
          <div class="status-banner status-safety" style={{ marginTop: "12px" }}>
            <IconAlert size={22} />
            <span>{t(lang, "trafficWarn")}</span>
          </div>
        )}
      </section>

      {/* Step Navigation (Manual override always available!) */}
      <div class="grid-2">
        <button
          type="button"
          class="btn"
          disabled={stepIndex <= 0}
          onClick={() => onStepChange(Math.max(0, stepIndex - 1))}
        >
          {t(lang, "prevStep")}
        </button>
        {isLast ? (
          <button type="button" class="btn btn-accent" onClick={onArrived}>
            <IconCheck size={22} />
            <span>{t(lang, "arrivedBtn")}</span>
          </button>
        ) : (
          <button
            type="button"
            class="btn btn-primary"
            onClick={() => onStepChange(Math.min(total - 1, stepIndex + 1))}
          >
            {lang === "mr" ? "मी येथे पोहोचलो →" : lang === "hi" ? "मैं यहाँ पहुँच गया →" : "I reached here →"}
          </button>
        )}
      </div>

      {/* Companion Action Grid */}
      <section class="grid-2" aria-label="Journey actions">
        <button
          type="button"
          class="btn"
          onClick={() => speak(text, lang, true, preferredVoice)}
        >
          <IconVolume size={20} />
          <span>{t(lang, "repeat")}</span>
        </button>
        <button
          type="button"
          class="btn"
          onClick={() => onOpenCamera(step.showBusCheck ? "bus" : "arrow")}
        >
          <IconCamera size={20} />
          <span>{t(lang, "camera")}</span>
        </button>
        <button type="button" class="btn" onClick={onOpenDriverCard}>
          <IconCard size={20} />
          <span>{t(lang, "driverCard")}</span>
        </button>
        <button type="button" class="btn btn-warn" onClick={onMissedBus}>
          <IconRefresh size={20} />
          <span>{t(lang, "missedBus")}</span>
        </button>
      </section>

      <button type="button" class="btn btn-block" onClick={() => setShowMap((v) => !v)}>
        <IconMap size={20} />
        <span>
          {showMap
            ? t(lang, "hideMap")
            : lang === "mr"
              ? "माझे स्थान आणि थांबा नकाशावर पहा"
              : lang === "hi"
                ? "मेरी लोकेशन और स्टॉप मैप पर देखें"
                : "Show Live Street Map & Nearest Stop"}
        </span>
      </button>
      {showMap && (
        <Suspense fallback={<div class="card">Loading map…</div>}>
          <LiveStreetMap
            originStopId={option.originStopId}
            destinationStopId={step.stopId ?? option.destinationStopId}
            userCoords={userCoords ?? null}
            routeMode={step.kind === "walk" ? "foot" : option.routeId ? "foot" : "driving"}
            height={280}
            lang={lang}
          />
        </Suspense>
      )}

      {/* Full Journey Checklist so you never feel lost */}
      <section class="card" style={{ padding: "12px 14px" }}>
        <p class="section-label" style={{ marginBottom: "8px" }}>
          {lang === "mr" ? "संपूर्ण प्रवास पायऱ्या" : lang === "hi" ? "पूरी यात्रा के कदम" : "All journey steps"}
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "0.84rem" }}>
          {option.steps.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onStepChange(idx)}
              style={{
                textAlign: "left",
                border: "1.5px solid",
                borderColor: idx === stepIndex ? "var(--primary)" : "var(--border)",
                background: idx === stepIndex ? "var(--surface-muted)" : "transparent",
                borderRadius: "10px",
                padding: "8px 10px",
                fontWeight: idx === stepIndex ? 800 : 500,
                opacity: idx < stepIndex ? 0.6 : 1,
              }}
            >
              {idx < stepIndex ? "✓ " : idx === stepIndex ? "● " : `${idx + 1}. `}
              {pickLoc(s.instruction, lang)}
            </button>
          ))}
        </div>
      </section>

      <a href="tel:112" class="btn btn-danger btn-block" role="button">
        <IconPhone size={20} />
        <span>{t(lang, "helpSos")}</span>
      </a>
    </main>
  );
}
