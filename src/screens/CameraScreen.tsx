import { useEffect, useRef, useState } from "preact/hooks";
import { DEMO_WALK } from "../data";
import { pickLoc, t } from "../i18n";
import { checkBusBoard } from "../lib/api";
import { bearingDegrees, haversineMeters, relativeTurnAngle } from "../lib/geo";
import { speak } from "../lib/speech";
import type { Lang } from "../types/transit";
import { IconAlert, IconArrowUp, IconCamera } from "../components/Icons";

export default function CameraScreen({
  initialMode,
  expectedRouteNumber,
  destinationName,
  lang,
  voiceEnabled,
  preferredVoice,
}: {
  initialMode: "arrow" | "bus";
  expectedRouteNumber: string;
  destinationName: string;
  lang: Lang;
  voiceEnabled: boolean;
  preferredVoice: string;
}) {
  const [mode, setMode] = useState<"arrow" | "bus">(initialMode);
  const [camActive, setCamActive] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [heading, setHeading] = useState<number | null>(null);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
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
        video: { facingMode: { ideal: "environment" }, width: { ideal: 640 }, height: { ideal: 480 } },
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

  // Start GPS + compass listeners (fallback gracefully if absent)
  useEffect(() => {
    let watchId: number | null = null;
    if ("geolocation" in navigator) {
      watchId = navigator.geolocation.watchPosition(
        (pos) => setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        () => {},
        { enableHighAccuracy: true, maximumAge: 3000, timeout: 8000 }
      );
    }

    const onOrient = (ev: DeviceOrientationEvent) => {
      const webkit = (ev as unknown as { webkitCompassHeading?: number }).webkitCompassHeading;
      if (typeof webkit === "number") setHeading(webkit);
      else if (typeof ev.alpha === "number") setHeading((360 - ev.alpha) % 360);
    };
    window.addEventListener("deviceorientation", onOrient);

    return () => {
      if (watchId !== null && "geolocation" in navigator) navigator.geolocation.clearWatch(watchId);
      window.removeEventListener("deviceorientation", onOrient);
      stopCamera();
    };
  }, []);

  const targetWp = DEMO_WALK[1] ?? DEMO_WALK[0]!;
  const distanceM = coords
    ? Math.round(haversineMeters(coords.lat, coords.lng, targetWp.lat, targetWp.lng))
    : null;
  const bearing = coords
    ? bearingDegrees(coords.lat, coords.lng, targetWp.lat, targetWp.lng)
    : 12;
  const arrowAngle = heading !== null ? relativeTurnAngle(bearing, heading) : bearing;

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
      const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
      const base64 = dataUrl.split(",")[1] ?? "";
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

      <div class="grid-2">
        <button
          type="button"
          class={`btn ${mode === "arrow" ? "btn-primary" : ""}`}
          onClick={() => setMode("arrow")}
        >
          {t(lang, "camModeArrow")}
        </button>
        <button
          type="button"
          class={`btn ${mode === "bus" ? "btn-primary" : ""}`}
          onClick={() => setMode("bus")}
        >
          {t(lang, "camModeBus")}
        </button>
      </div>

      <div class="camera-box">
        <video
          ref={videoRef}
          class="camera-video"
          muted
          playsInline
          autoPlay
          style={{ display: camActive ? "block" : "none" }}
        />
        {!camActive && (
          <div style={{ textAlign: "center", color: "#ffffff", padding: "24px" }}>
            <IconCamera size={40} />
            <p style={{ margin: "10px 0 14px" }}>{camError ?? t(lang, "cameraTitle")}</p>
            <button type="button" class="btn btn-accent" onClick={startCamera}>
              {t(lang, "camStart")}
            </button>
          </div>
        )}
        {mode === "arrow" && (
          <div class="compass-overlay">
            <div
              class="arrow-circle"
              style={{ transform: `rotate(${Math.round(arrowAngle)}deg)` }}
              aria-label="Direction arrow"
            >
              <IconArrowUp size={74} />
            </div>
            <p style={{ color: "#fff", background: "rgba(0,0,0,0.68)", padding: "6px 12px", borderRadius: "10px", fontWeight: 700, marginTop: "12px" }}>
              {distanceM !== null ? `${distanceM} ${t(lang, "mUnit")} · ${pickLoc(targetWp.label, lang)}` : pickLoc(targetWp.label, lang)}
            </p>
          </div>
        )}
      </div>

      {camActive && (
        <div class="grid-2">
          {mode === "bus" ? (
            <button
              type="button"
              class="btn btn-accent"
              disabled={checking}
              onClick={captureAndCheckBus}
            >
              {checking ? t(lang, "camChecking") : t(lang, "camCheckBus")}
            </button>
          ) : (
            <button type="button" class="btn" onClick={() => speak(pickLoc(targetWp.instruction, lang), lang, true, preferredVoice)}>
              {t(lang, "repeat")}
            </button>
          )}
          <button type="button" class="btn btn-danger" onClick={stopCamera}>
            {t(lang, "camStop")}
          </button>
        </div>
      )}

      {mode === "arrow" && (
        <div class="card">
          <p class="heading-md">{pickLoc(targetWp.instruction, lang)}</p>
          {(!coords || heading === null) && (
            <p class="muted" style={{ fontSize: "0.86rem", marginTop: "8px" }}>
              {t(lang, "camCompassFallback")} {t(lang, "camCalibrate")}
            </p>
          )}
        </div>
      )}

      {mode === "bus" && busResult && (
        <div
          class="card"
          style={{
            borderColor:
              busResult.isMatch === true
                ? "var(--accent)"
                : busResult.isMatch === false
                  ? "var(--danger)"
                  : "var(--warn)",
            background:
              busResult.isMatch === true
                ? "var(--accent-bg)"
                : busResult.isMatch === false
                  ? "var(--danger-bg)"
                  : "var(--warn-bg)",
          }}
        >
          <p class="heading-lg">
            {busResult.isMatch === true
              ? "YES — Match!"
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
