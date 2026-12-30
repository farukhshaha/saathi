import { useEffect, useRef, useState } from "preact/hooks";
import { t } from "../i18n";
import { checkBusBoard } from "../lib/api";
import { speak } from "../lib/speech";
import type { Lang } from "../types/transit";
import { IconAlert, IconCamera } from "../components/Icons";

/**
 * Clean, rock-solid Bus-Board Photo Helper ("Is this my bus?") powered by Gemini Vision.
 * (Broken AR/VR ground-line overlay removed for reliability & clarity.)
 */
export default function CameraScreen({
  expectedRouteNumber,
  destinationName,
  lang,
  voiceEnabled,
  preferredVoice,
}: {
  initialMode?: "arrow" | "bus";
  expectedRouteNumber: string;
  destinationName: string;
  originStopId?: string;
  destinationStopId?: string;
  lang: Lang;
  voiceEnabled: boolean;
  preferredVoice: string;
}) {
  const [camActive, setCamActive] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [busResult, setBusResult] = useState<{
    isMatch: boolean | null;
    detectedText: string;
    spokenAnswer: string;
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCamActive(false);
  };

  const startCamera = async () => {
    setCamError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCamActive(true);
    } catch {
      setCamError("Camera permission blocked or unavailable on this device.");
    }
  };

  useEffect(() => {
    return () => stopCamera();
  }, []);

  const captureAndCheckBus = async () => {
    if (!videoRef.current || !camActive) return;
    setChecking(true);
    setBusResult(null);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 480;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("No canvas");
      ctx.drawImage(videoRef.current, 0, 0, 640, 480);
      const base64 = canvas.toDataURL("image/jpeg", 0.72).split(",")[1] ?? "";
      const res = await checkBusBoard({
        imageBase64: base64,
        expectedRouteNumber,
        destinationName,
        lang,
      });
      setBusResult({
        isMatch: res.isMatch,
        detectedText: res.detectedText,
        spokenAnswer: res.spokenAnswer,
      });
      speak(res.spokenAnswer, lang, voiceEnabled, preferredVoice);
    } catch {
      setBusResult({
        isMatch: null,
        detectedText: "Offline / failed",
        spokenAnswer: "Could not read board right now. Please ask the conductor.",
      });
    } finally {
      setChecking(false);
    }
  };

  return (
    <main class="screen screen-no-nav">
      <div class="status-banner status-safety" role="alert">
        <IconAlert size={22} />
        <span>{t(lang, "trafficWarn")}</span>
      </div>

      <section class="card" style={{ padding: "12px 14px" }}>
        <p class="section-label" style={{ marginBottom: "4px" }}>{t(lang, "camModeBus")}</p>
        <p class="muted" style={{ fontSize: "0.88rem" }}>
          Point your camera at the bus number / destination board. Looking for:{" "}
          <strong>{expectedRouteNumber} ({destinationName})</strong>
        </p>
      </section>

      <div class="camera-box" style={{ minHeight: "340px", background: "#0b1c2e" }}>
        <video
          ref={videoRef}
          class="camera-video"
          muted
          playsInline
          autoPlay
          style={{ display: camActive ? "block" : "none", height: "340px" }}
        />
        {!camActive && (
          <div style={{ textAlign: "center", color: "#fff", padding: "24px" }}>
            <IconCamera size={42} />
            <p style={{ margin: "10px 0 14px" }}>{camError ?? t(lang, "camModeBus")}</p>
            <button type="button" class="btn btn-accent" onClick={startCamera}>
              {t(lang, "camStart")}
            </button>
          </div>
        )}
      </div>

      {camActive && (
        <div class="grid-2">
          <button
            type="button"
            class="btn btn-accent"
            disabled={checking}
            onClick={captureAndCheckBus}
          >
            {checking ? t(lang, "camChecking") : t(lang, "camCheckBus")}
          </button>
          <button type="button" class="btn btn-danger" onClick={stopCamera}>
            {t(lang, "camStop")}
          </button>
        </div>
      )}

      {busResult && (
        <div
          class="card"
          style={{
            borderColor:
              busResult.isMatch === true ? "var(--accent)" : busResult.isMatch === false ? "var(--danger)" : "var(--warn)",
            background:
              busResult.isMatch === true ? "var(--accent-bg)" : busResult.isMatch === false ? "var(--danger-bg)" : "var(--warn-bg)",
          }}
        >
          <p class="heading-lg">
            {busResult.isMatch === true
              ? "YES — This is your bus!"
              : busResult.isMatch === false
                ? "NO — Different bus"
                : "Unclear — Ask conductor"}
          </p>
          <p style={{ margin: "6px 0 0", fontWeight: 600 }}>{busResult.spokenAnswer}</p>
          <p class="muted" style={{ fontSize: "0.82rem", marginTop: "6px" }}>
            Board text: {busResult.detectedText}
          </p>
        </div>
      )}
    </main>
  );
}
