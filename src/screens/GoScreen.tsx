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
 * Calm, clutter-free Google Maps-style Navigation screen:
 * - Clean top green card: step progress + live distance + PRIMARY "I reached here →" button
 * - Large edge-to-edge interactive OpenStreetMap with subtle traffic reminder pill
 * - Minimal bottom bar: ONLY Repeat · Check Bus · More (tucks Prev / Driver Card / Missed Bus / Steps / 112 cleanly)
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
  const [showMore, setShowMore] = useState(false);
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
      prefetchSpeech(pickLoc(nextStep.instruction, lang), lang, preferredVoice);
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
        background: "var(--bg)",
        paddingBottom: 0,
      }}
    >
      {/* Clean Top Green Instruction Card WITH Primary "I reached here →" Button */}
      <section
        style={{
          background: "#0d6e2d",
          color: "#ffffff",
          padding: "14px 16px 12px",
          borderBottomLeftRadius: "20px",
          borderBottomRightRadius: "20px",
          boxShadow: "0 4px 14px rgba(0, 0, 0, 0.16)",
          display: "flex",
          flexDirection: "column",
          gap: "10px",
          zIndex: 10,
        }}
      >
        <div class="row-between">
          <span style={{ fontSize: "0.82rem", fontWeight: 700, opacity: 0.92 }}>
            {t(lang, "stepOf", { i: stepIndex + 1, n: total })}
          </span>
          {liveDistToStepM !== null && (
            <span
              class="tabular"
              style={{
                background: "rgba(255,255,255,0.22)",
                padding: "3px 10px",
                borderRadius: "999px",
                fontSize: "0.82rem",
                fontWeight: 800,
              }}
            >
              {liveDistToStepM >= 1000
                ? `${(liveDistToStepM / 1000).toFixed(2)} km left`
                : `${liveDistToStepM} m left`}
            </span>
          )}
        </div>

        <h2 style={{ margin: 0, fontSize: "1.26rem", lineHeight: 1.32, fontWeight: 800 }}>
          {text}
        </h2>

        {replanned && (
          <div style={{ fontSize: "0.8rem", fontWeight: 700, color: "#fef08a" }}>
            {t(lang, "replannedNotice")}
          </div>
        )}

        {/* Primary button right inside the green card — impossible to miss! */}
        {isLast ? (
          <button
            type="button"
            onClick={onArrived}
            class="btn btn-block"
            style={{
              background: "#ffffff",
              color: "#0b5e20",
              borderColor: "#ffffff",
              minHeight: "52px",
              fontSize: "1.05rem",
              fontWeight: 800,
            }}
          >
            <IconCheck size={22} />
            <span>{t(lang, "arrivedBtn")}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onStepChange(Math.min(total - 1, stepIndex + 1))}
            class="btn btn-block"
            style={{
              background: "#ffffff",
              color: "#0b5e20",
              borderColor: "#ffffff",
              minHeight: "50px",
              fontSize: "1.02rem",
              fontWeight: 800,
            }}
          >
            <IconCheck size={20} />
            <span>
              {lang === "mr"
                ? "मी येथे पोहोचलो →"
                : lang === "hi"
                  ? "मैं यहाँ पहुँच गया →"
                  : "I reached here →"}
            </span>
          </button>
        )}

        <div
          class="progress-track"
          style={{ height: "5px", background: "rgba(255,255,255,0.28)", border: 0 }}
          aria-hidden="true"
        >
          <div class="progress-fill" style={{ width: `${pct}%`, background: "#86efac" }} />
        </div>
      </section>

      {/* Spacious Live OpenStreetMap */}
      <div style={{ flex: 1, padding: "10px 10px 6px", position: "relative" }}>
        <Suspense fallback={<div class="card">Loading map…</div>}>
          <LiveStreetMap
            originStopId={option.originStopId}
            destinationStopId={step.stopId ?? option.destinationStopId}
            userCoords={userCoords ?? null}
            routeMode={step.kind === "walk" ? "foot" : option.routeId ? "foot" : "driving"}
            height={380}
            lang={lang}
          />
        </Suspense>
        {step.showTrafficWarning && (
          <div
            style={{
              marginTop: "6px",
              display: "flex",
              alignItems: "center",
              gap: "6px",
              fontSize: "0.82rem",
              fontWeight: 700,
              color: "var(--danger)",
              padding: "4px 8px",
            }}
            role="alert"
          >
            <IconAlert size={16} />
            <span>{t(lang, "trafficWarn")}</span>
          </div>
        )}
      </div>

      {/* Minimal Calm Bottom Bar (Only 3 Buttons + Expandable More Drawer) */}
      <section
        style={{
          background: "var(--surface)",
          borderTop: "2px solid var(--border)",
          borderTopLeftRadius: "20px",
          borderTopRightRadius: "20px",
          padding: "10px 12px calc(12px + var(--safe-bottom))",
          display: "flex",
          flexDirection: "column",
          gap: "10px",
          boxShadow: "0 -3px 14px rgba(0,0,0,0.08)",
        }}
      >
        <div class="grid-3">
          <button
            type="button"
            class="btn"
            style={{ minHeight: "48px", padding: "8px 6px", fontSize: "0.86rem" }}
            onClick={() => speak(text, lang, true, preferredVoice)}
          >
            <IconVolume size={19} />
            <span>{t(lang, "repeat")}</span>
          </button>
          <button
            type="button"
            class="btn"
            style={{ minHeight: "48px", padding: "8px 6px", fontSize: "0.86rem" }}
            onClick={() => onOpenCamera("bus")}
          >
            <IconCamera size={19} />
            <span>Bus?</span>
          </button>
          <button
            type="button"
            class={`btn ${showMore ? "btn-primary" : ""}`}
            style={{ minHeight: "48px", padding: "8px 6px", fontSize: "0.86rem" }}
            aria-expanded={showMore}
            onClick={() => setShowMore((v) => !v)}
          >
            <span>{showMore ? "Close" : "More"}</span>
          </button>
        </div>

        {showMore && (
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", paddingTop: "4px", borderTop: "1px solid var(--border)" }}>
            <div class="grid-2">
              <button
                type="button"
                class="btn"
                style={{ minHeight: "46px", fontSize: "0.86rem" }}
                disabled={stepIndex <= 0}
                onClick={() => {
                  onStepChange(Math.max(0, stepIndex - 1));
                  setShowMore(false);
                }}
              >
                ← {t(lang, "prevStep")}
              </button>
              <button
                type="button"
                class="btn"
                style={{ minHeight: "46px", fontSize: "0.86rem" }}
                onClick={onOpenDriverCard}
              >
                <IconCard size={18} />
                <span>{t(lang, "driverCard")}</span>
              </button>
              <button
                type="button"
                class="btn btn-warn"
                style={{ minHeight: "46px", fontSize: "0.86rem" }}
                onClick={() => {
                  onMissedBus();
                  setShowMore(false);
                }}
              >
                <IconRefresh size={18} />
                <span>{t(lang, "missedBus")}</span>
              </button>
              <a
                href="tel:112"
                class="btn btn-danger"
                style={{ minHeight: "46px", fontSize: "0.86rem" }}
                role="button"
              >
                <IconPhone size={18} />
                <span>SOS 112</span>
              </a>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "5px", maxHeight: "150px", overflowY: "auto" }}>
              {option.steps.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    onStepChange(idx);
                    setShowMore(false);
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
                    opacity: idx < stepIndex ? 0.65 : 1,
                  }}
                >
                  {idx < stepIndex ? "✓ " : idx === stepIndex ? "● " : `${idx + 1}. `}
                  {pickLoc(s.instruction, lang)}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
