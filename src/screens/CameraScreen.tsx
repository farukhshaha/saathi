import { lazy, Suspense } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
import { DEMO_WALK, STOP_BY_ID } from "../data";
import { pickLoc, t } from "../i18n";
import { checkBusBoard } from "../lib/api";
import { bearingDegrees, haversineMeters, relativeTurnAngle } from "../lib/geo";
import type { StreetRouteResult } from "../lib/routing";
import { speak } from "../lib/speech";
import type { Lang } from "../types/transit";
import { IconAlert, IconCamera } from "../components/Icons";

const LiveStreetMap = lazy(() => import("../components/LiveStreetMap"));

function smoothAngle(prev: number, next: number, alpha = 0.2): number {
  const diff = (((next - prev) + 540) % 360) - 180;
  return (prev + diff * alpha + 360) % 360;
}

export default function CameraScreen({
  initialMode,
  expectedRouteNumber,
  destinationName,
  originStopId,
  destinationStopId,
  lang,
  voiceEnabled,
  preferredVoice,
}: {
  initialMode: "arrow" | "bus";
  expectedRouteNumber: string;
  destinationName: string;
  originStopId?: string;
  destinationStopId?: string;
  lang: Lang;
  voiceEnabled: boolean;
  preferredVoice: string;
}) {
  const [mode, setMode] = useState<"arrow" | "bus">(initialMode);
  const [camActive, setCamActive] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [demoWalkSim, setDemoWalkSim] = useState(false);
  const [simStep, setSimStep] = useState(0);
  const [heading, setHeading] = useState<number | null>(null);
  const [compassNeeded, setCompassNeeded] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lng: number; accuracy?: number } | null>(null);
  const [streetRoute, setStreetRoute] = useState<StreetRouteResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [busResult, setBusResult] = useState<{
    isMatch: boolean | null;
    detectedText: string;
    spokenAnswer: string;
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hudCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const smoothHeadingRef = useRef<number>(0);
  const arrowAngleRef = useRef<number>(0);

  const destStop = destinationStopId ? STOP_BY_ID[destinationStopId] : undefined;
  const origStop = originStopId ? STOP_BY_ID[originStopId] : undefined;

  const activeCoords = demoWalkSim
    ? {
        lat: DEMO_WALK[Math.min(simStep, DEMO_WALK.length - 1)]!.lat,
        lng: DEMO_WALK[Math.min(simStep, DEMO_WALK.length - 1)]!.lng,
      }
    : coords ?? (origStop?.lat && origStop?.lng ? { lat: origStop.lat, lng: origStop.lng } : null);

  // Use the NEXT REAL OSRM street maneuver as the AR arrow target!
  const nextManeuver = streetRoute?.maneuvers?.find((m) => m.type !== "depart") ?? streetRoute?.maneuvers?.[0];
  const targetLat = nextManeuver?.lat ?? destStop?.lat ?? DEMO_WALK[1]!.lat;
  const targetLng = nextManeuver?.lng ?? destStop?.lng ?? DEMO_WALK[1]!.lng;
  const totalDistM =
    activeCoords && destStop?.lat && destStop?.lng
      ? Math.round(haversineMeters(activeCoords.lat, activeCoords.lng, destStop.lat, destStop.lng))
      : streetRoute?.distanceM ?? null;
  const stepDistM = activeCoords
    ? Math.round(haversineMeters(activeCoords.lat, activeCoords.lng, targetLat, targetLng))
    : null;
  const bearing = activeCoords
    ? bearingDegrees(activeCoords.lat, activeCoords.lng, targetLat, targetLng)
    : 0;
  const liveTurn =
    heading !== null ? relativeTurnAngle(bearing, heading) : demoWalkSim ? (simStep === 1 ? 330 : 0) : 0;
  arrowAngleRef.current = liveTurn;

  const turnText = (() => {
    const a = liveTurn;
    if (a <= 28 || a >= 332) {
      return lang === "mr" ? "सरळ पुढे चाला" : lang === "hi" ? "सीधे आगे चलें" : "Walk straight";
    }
    if (a > 28 && a < 145) {
      return lang === "mr" ? "उजवीकडे वळा" : lang === "hi" ? "दाएँ मुड़ें" : "Turn right";
    }
    if (a > 215 && a < 332) {
      return lang === "mr" ? "डावीकडे वळा" : lang === "hi" ? "बाएँ मुड़ें" : "Turn left";
    }
    return lang === "mr" ? "मागे वळा" : lang === "hi" ? "पीछे मुड़ें" : "Turn around";
  })();

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCamActive(false);
  };

  const requestCompassPermission = async () => {
    try {
      const DOE = DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<"granted" | "denied">;
      };
      if (typeof DOE.requestPermission === "function") {
        const res = await DOE.requestPermission();
        if (res === "granted") setCompassNeeded(false);
      }
    } catch {
      // ignore
    }
  };

  const startCamera = async () => {
    setCamError(null);
    await requestCompassPermission();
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
      setCamError("Camera unavailable here — live OpenStreetMap below is still active.");
    }
  };

  useEffect(() => {
    let watchId: number | null = null;
    if ("geolocation" in navigator) {
      watchId = navigator.geolocation.watchPosition(
        (pos) =>
          setCoords({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
          }),
        () => {},
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 8000 }
      );
    }
    const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    if (typeof DOE.requestPermission === "function") setCompassNeeded(true);

    const onOrient = (ev: DeviceOrientationEvent) => {
      const webkit = (ev as unknown as { webkitCompassHeading?: number }).webkitCompassHeading;
      let raw: number | null = null;
      if (typeof webkit === "number") raw = webkit;
      else if (typeof ev.alpha === "number") raw = (360 - ev.alpha) % 360;
      if (raw !== null) {
        const smoothed = smoothAngle(smoothHeadingRef.current, raw, 0.22);
        smoothHeadingRef.current = smoothed;
        setHeading(Math.round(smoothed));
      }
    };
    window.addEventListener("deviceorientationabsolute" as keyof WindowEventMap, onOrient as EventListener);
    window.addEventListener("deviceorientation", onOrient);

    return () => {
      if (watchId !== null && "geolocation" in navigator) navigator.geolocation.clearWatch(watchId);
      window.removeEventListener("deviceorientationabsolute" as keyof WindowEventMap, onOrient as EventListener);
      window.removeEventListener("deviceorientation", onOrient);
      stopCamera();
    };
  }, []);

  useEffect(() => {
    if (!demoWalkSim) return;
    const id = setInterval(() => setSimStep((s) => (s + 1) % DEMO_WALK.length), 3500);
    return () => clearInterval(id);
  }, [demoWalkSim]);

  // 60fps AR ground path ribbon + scrolling chevrons steered to NEXT street maneuver
  useEffect(() => {
    if (mode !== "arrow") return;
    let raf = 0;
    const draw = (time: number) => {
      const canvas = hudCanvasRef.current;
      if (!canvas) {
        raf = requestAnimationFrame(draw);
        return;
      }
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        raf = requestAnimationFrame(draw);
        return;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const signed = (((arrowAngleRef.current + 540) % 360) - 180) / 90;
      const curveOffset = Math.max(-1.05, Math.min(1.05, signed)) * (w * 0.34);
      const startX = w / 2;
      const startY = h * 0.96;
      const horizonY = h * 0.36;
      const endX = w / 2 + curveOffset;

      const grad = ctx.createLinearGradient(startX, startY, endX, horizonY);
      grad.addColorStop(0, "rgba(34, 197, 94, 0.78)");
      grad.addColorStop(0.6, "rgba(56, 189, 248, 0.65)");
      grad.addColorStop(1, "rgba(56, 189, 248, 0.08)");

      ctx.beginPath();
      ctx.moveTo(startX - w * 0.16, startY);
      ctx.quadraticCurveTo(w / 2 + curveOffset * 0.28 - w * 0.07, h * 0.64, endX - 16, horizonY);
      ctx.lineTo(endX + 16, horizonY);
      ctx.quadraticCurveTo(w / 2 + curveOffset * 0.28 + w * 0.07, h * 0.64, startX + w * 0.16, startY);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      const count = 5;
      const speed = (time * 0.0014) % 1;
      for (let i = 0; i < count; i++) {
        const p = (i / count + speed) % 1;
        const tC = 1 - p;
        const cx = (1 - p) * (1 - p) * startX + 2 * (1 - p) * p * (w / 2 + curveOffset * 0.28) + p * p * endX;
        const cy = (1 - p) * (1 - p) * startY + 2 * (1 - p) * p * (h * 0.64) + p * p * horizonY;
        const halfW = 12 + tC * 32;
        const chevH = 7 + tC * 14;
        ctx.beginPath();
        ctx.moveTo(cx - halfW, cy + chevH * 0.5);
        ctx.lineTo(cx, cy - chevH * 0.5);
        ctx.lineTo(cx + halfW, cy + chevH * 0.5);
        ctx.strokeStyle = `rgba(255,255,255,${0.25 + Math.sin(p * Math.PI) * 0.72})`;
        ctx.lineWidth = 3 + tC * 3.5;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(endX, horizonY - 10, 9 + Math.sin(time * 0.006) * 2.5, 0, Math.PI * 2);
      ctx.fillStyle = "#22c55e";
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();

      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [mode]);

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
      setBusResult({ isMatch: res.isMatch, detectedText: res.detectedText, spokenAnswer: res.spokenAnswer });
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
        <button type="button" class={`btn ${mode === "arrow" ? "btn-primary" : ""}`} onClick={() => setMode("arrow")}>
          Camera + Street Map
        </button>
        <button type="button" class={`btn ${mode === "bus" ? "btn-primary" : ""}`} onClick={() => setMode("bus")}>
          {t(lang, "camModeBus")}
        </button>
      </div>

      {/* TOP HALF: Live Camera + AR Chevrons aimed at next real street turn */}
      <div
        class="camera-box"
        style={{
          minHeight: mode === "arrow" ? "260px" : "340px",
          background: "linear-gradient(180deg, #0b1c2e 0%, #102a43 45%, #0f172a 100%)",
        }}
      >
        <video
          ref={videoRef}
          class="camera-video"
          muted
          playsInline
          autoPlay
          style={{
            display: camActive ? "block" : "none",
            height: mode === "arrow" ? "260px" : "340px",
          }}
        />
        {mode === "arrow" && (
          <canvas
            ref={hudCanvasRef}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
            aria-hidden="true"
          />
        )}
        {mode === "arrow" && (
          <div
            style={{
              position: "absolute",
              top: "10px",
              left: "10px",
              right: "10px",
              background: "rgba(10, 26, 44, 0.88)",
              border: "2px solid #38bdf8",
              borderRadius: "12px",
              padding: "8px 12px",
              color: "#fff",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
            }}
          >
            <div>
              <div style={{ fontSize: "1rem", fontWeight: 800, color: "#4ade80" }}>{turnText}</div>
              <div style={{ fontSize: "0.78rem", color: "#cbd5e1" }}>
                {nextManeuver ? nextManeuver.instruction : destStop ? pickLoc(destStop.name, lang) : destinationName}
              </div>
            </div>
            <div style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
              <div style={{ fontSize: "1.15rem", fontWeight: 900 }}>
                {stepDistM !== null ? `${stepDistM} m` : "GPS"}
              </div>
              <div style={{ fontSize: "0.7rem", color: "#94a3b8" }}>
                {totalDistM !== null ? `total ${totalDistM} m` : heading !== null ? `${heading}°` : ""}
              </div>
            </div>
          </div>
        )}
        {!camActive && (
          <div style={{ textAlign: "center", color: "#ffffff", padding: "14px", zIndex: 3, marginTop: mode === "arrow" ? "64px" : 0 }}>
            <button type="button" class="btn btn-accent" onClick={startCamera}>
              <IconCamera size={22} />
              <span>{t(lang, "camStart")}</span>
            </button>
            {camError && <p style={{ margin: "8px 0 0", fontSize: "0.8rem", color: "#fde68a" }}>{camError}</p>}
          </div>
        )}
      </div>

      {/* Controls */}
      <div class="grid-2">
        {camActive ? (
          mode === "bus" ? (
            <button type="button" class="btn btn-accent" disabled={checking} onClick={captureAndCheckBus}>
              {checking ? t(lang, "camChecking") : t(lang, "camCheckBus")}
            </button>
          ) : (
            <button type="button" class="btn" onClick={() => speak(`${turnText}. ${t(lang, "trafficWarn")}`, lang, true, preferredVoice)}>
              {t(lang, "repeat")}
            </button>
          )
        ) : (
          <button
            type="button"
            class={`btn ${demoWalkSim ? "btn-primary" : ""}`}
            onClick={() => setDemoWalkSim((v) => !v)}
          >
            {demoWalkSim ? "Stop Walk Demo" : "Test Walk Demo"}
          </button>
        )}
        {camActive ? (
          <button type="button" class="btn btn-danger" onClick={stopCamera}>
            {t(lang, "camStop")}
          </button>
        ) : compassNeeded ? (
          <button type="button" class="btn btn-primary" onClick={requestCompassPermission}>
            Enable Compass
          </button>
        ) : (
          <button type="button" class="btn" onClick={() => speak(`${turnText}. ${t(lang, "trafficWarn")}`, lang, true, preferredVoice)}>
            {t(lang, "repeat")}
          </button>
        )}
      </div>

      {/* BOTTOM HALF: REAL Interactive OpenStreetMap + OSRM Street-Following Path */}
      {mode === "arrow" && (
        <Suspense fallback={<div class="card">Loading OpenStreetMap…</div>}>
          <LiveStreetMap
            originStopId={originStopId}
            destinationStopId={destinationStopId}
            userCoords={coords}
            routeMode="foot"
            height={280}
            lang={lang}
            onRouteLoaded={setStreetRoute}
          />
        </Suspense>
      )}

      {mode === "bus" && busResult && (
        <div
          class="card"
          style={{
            borderColor: busResult.isMatch === true ? "var(--accent)" : busResult.isMatch === false ? "var(--danger)" : "var(--warn)",
            background: busResult.isMatch === true ? "var(--accent-bg)" : busResult.isMatch === false ? "var(--danger-bg)" : "var(--warn-bg)",
          }}
        >
          <p class="heading-lg">
            {busResult.isMatch === true ? "YES — Match!" : busResult.isMatch === false ? "NO — Different bus" : "Unclear — Ask conductor"}
          </p>
          <p style={{ margin: "6px 0 0", fontWeight: 600 }}>{busResult.spokenAnswer}</p>
          <p class="muted" style={{ fontSize: "0.82rem", marginTop: "6px" }}>Board text: {busResult.detectedText}</p>
        </div>
      )}
    </main>
  );
}
