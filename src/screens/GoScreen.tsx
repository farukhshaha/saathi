import { lazy, Suspense } from "preact/compat";
import { useEffect, useState } from "preact/hooks";
import { pickLoc, t } from "../i18n";
import { prefetchSpeech, speak, vibrate } from "../lib/speech";
import type { JourneyOption, Lang } from "../types/transit";
import { IconAlert, IconCamera, IconCard, IconCheck, IconMap, IconPhone, IconRefresh, IconVolume } from "../components/Icons";

const LiveStreetMap = lazy(() => import("../components/LiveStreetMap"));

export function GoScreen({
  option,
  stepIndex,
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
  const total = option.steps.length;
  const pct = total > 0 ? Math.round(((stepIndex + 1) / total) * 100) : 0;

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

      {/* Single Clear Instruction Card */}
      <section class="card card-highlight" style={{ padding: "24px 18px" }}>
        <h2 class="heading-lg" style={{ fontSize: "1.55rem", lineHeight: 1.38 }}>
          {text}
        </h2>
        {step.showTrafficWarning && (
          <div class="status-banner status-safety" style={{ marginTop: "16px" }}>
            <IconAlert size={22} />
            <span>{t(lang, "trafficWarn")}</span>
          </div>
        )}
      </section>

      {/* Step Navigation */}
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
            {t(lang, "nextStep")}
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
            destinationStopId={option.destinationStopId}
            routeMode={option.routeId ? "foot" : "driving"}
            height={280}
            lang={lang}
          />
        </Suspense>
      )}

      <a href="tel:112" class="btn btn-danger btn-block" role="button">
        <IconPhone size={20} />
        <span>{t(lang, "helpSos")}</span>
      </a>
    </main>
  );
}
