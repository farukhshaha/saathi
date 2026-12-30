import { useEffect, useRef, useState } from "preact/hooks";
import { DEMO_WALK, STOPS, STOP_BY_ID } from "../data";
import { pickLoc, t } from "../i18n";
import { checkBusBoard } from "../lib/api";
import { bearingDegrees, haversineMeters, relativeTurnAngle } from "../lib/geo";
import { speak } from "../lib/speech";
import type { Lang } from "../types/transit";
import { IconAlert, IconCamera, IconMap } from "../components/Icons";

function smoothAngle(prev: number, next: number, alpha = 0.18): number {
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
  const [mapExpanded, setMapExpanded] = useState(false);
  const [demoWalkSim, setDemoWalkSim] = useState(false);
  const [simStep, setSimStep] = useState(0);
  const [heading, setHeading] = useState<number | null>(null);
  const [compassNeeded, setCompassNeeded] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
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

  // Pick REAL selected destination stop coordinates (not always hardcoded!)
  const destStop = destinationStopId ? STOP_BY_ID[destinationStopId] : undefined;
  const origStop = originStopId ? STOP_BY_ID[originStopId] : undefined;
  const targetWp =
    destStop && destStop.lat !== null && destStop.lng !== null
      ? {
          lat: destStop.lat,
          lng: destStop.lng,
          label: destStop.name,
          instruction: {
            mr: `${destStop.name.mr} च्या दिशेने चाला. रस्ता ओलांडण्यापूर्वी वाहतूक तपासा.`,
            hi: `${destStop.name.hi} की ओर चलें। सड़क पार करने से पहले ट्रैफ़िक देखें।`,
            en: `Head toward ${destStop.name.en}. Check traffic before crossing.`,
          },
        }
      : DEMO_WALK[1]!;

  const activeCoords = demoWalkSim
    ? {
        lat: DEMO_WALK[Math.min(simStep, DEMO_WALK.length - 1)]!.lat,
        lng: DEMO_WALK[Math.min(simStep, DEMO_WALK.length - 1)]!.lng,
      }
    : coords ?? (origStop?.lat && origStop?.lng ? { lat: origStop.lat, lng: origStop.lng } : null);

  const distanceM = activeCoords
    ? Math.round(haversineMeters(activeCoords.lat, activeCoords.lng, targetWp.lat, targetWp.lng))
    : null;
  const bearing = activeCoords
    ? bearingDegrees(activeCoords.lat, activeCoords.lng, targetWp.lat, targetWp.lng)
    : 0;
  const liveTurn = heading !== null ? relativeTurnAngle(bearing, heading) : demoWalkSim ? (simStep === 1 ? 330 : 0) : 0;
  arrowAngleRef.current = liveTurn;

  const turnText = (() => {
    const a = liveTurn;
    if (a <= 28 || a >= 332) {
      return lang === "mr" ? "सरळ पुढे चाला" : lang === "hi" ? "सीधे आगे चलें" : "Walk straight ahead";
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
      setCamError("Camera permission blocked — showing live AR HUD preview & map mode.");
    }
  };

  // Smooth GPS + Compass listeners
  useEffect(() => {
    let watchId: number | null = null;
    if ("geolocation" in navigator) {
      watchId = navigator.geolocation.watchPosition(
        (pos) => setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        () => {},
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 8000 }
      );
    }

    const DOE = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<string>;
    };
    if (typeof DOE.requestPermission === "function") setCompassNeeded(true);

    const onOrient = (ev: DeviceOrientationEvent) => {
      const webkit = (ev as unknown as { webkitCompassHeading?: number }).webkitCompassHeading;
      let raw: number | null = null;
      if (typeof webkit === "number") raw = webkit;
      else if (typeof ev.alpha === "number") raw = (360 - ev.alpha) % 360;
      if (raw !== null) {
        const smoothed = smoothAngle(smoothHeadingRef.current, raw, 0.2);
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

  // Optional demo walk simulator (smooth for indoor judge demos!)
  useEffect(() => {
    if (!demoWalkSim) return;
    const id = setInterval(() => {
      setSimStep((s) => (s + 1) % DEMO_WALK.length);
    }, 3500);
    return () => clearInterval(id);
  }, [demoWalkSim]);

  // 60fps Perspective AR Ground Path + Glowing Chevrons Canvas Overlay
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

      // Compute horizontal curve target from turn angle (-1 left .. +1 right)
      const signed = (((arrowAngleRef.current + 540) % 360) - 180) / 90;
      const curveOffset = Math.max(-1.1, Math.min(1.1, signed)) * (w * 0.34);

      const startX = w / 2;
      const startY = h * 0.96;
      const horizonY = h * 0.42;
      const endX = w / 2 + curveOffset;

      // Glowing perspective path ribbon on the ground
      const grad = ctx.createLinearGradient(startX, startY, endX, horizonY);
      grad.addColorStop(0, "rgba(34, 197, 94, 0.72)");
      grad.addColorStop(0.55, "rgba(56, 189, 248, 0.65)");
      grad.addColorStop(1, "rgba(56, 189, 248, 0.08)");

      ctx.beginPath();
      ctx.moveTo(startX - w * 0.16, startY);
      ctx.quadraticCurveTo(w / 2 + curveOffset * 0.25 - w * 0.08, h * 0.68, endX - 18, horizonY);
      ctx.lineTo(endX + 18, horizonY);
      ctx.quadraticCurveTo(w / 2 + curveOffset * 0.25 + w * 0.08, h * 0.68, startX + w * 0.16, startY);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      // Animated floating forward chevrons scrolling along the quadratic curve
      const count = 6;
      const speed = (time * 0.0012) % 1;
      for (let i = 0; i < count; i++) {
        const u = (i / count + speed) % 1;
        const tCurve = 1 - u; // 1 bottom -> 0 horizon
        const p = u; // 0 bottom -> 1 horizon
        const cx =
          (1 - p) * (1 - p) * startX +
          2 * (1 - p) * p * (w / 2 + curveOffset * 0.25) +
          p * p * endX;
        const cy =
          (1 - p) * (1 - p) * startY +
          2 * (1 - p) * p * (h * 0.68) +
          p * p * horizonY;
        const halfW = (14 + tCurve * 34);
        const chevH = (8 + tCurve * 16);
        const alpha = Math.sin(p * Math.PI);

        ctx.save();
        ctx.translate(cx, cy);
        ctx.beginPath();
        ctx.moveTo(-halfW, chevH * 0.5);
        ctx.lineTo(0, -chevH * 0.5);
        ctx.lineTo(halfW, chevH * 0.5);
        ctx.strokeStyle = `rgba(255, 255, 255, ${0.25 + alpha * 0.72})`;
        ctx.lineWidth = 3 + tCurve * 4;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke();
        ctx.restore();
      }

      // Floating destination beacon dot at the horizon end
      ctx.beginPath();
      ctx.arc(endX, horizonY - 12, 11 + Math.sin(time * 0.006) * 2.5, 0, Math.PI * 2);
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

  // Compute fused mini-map coordinates
  const validStops = STOPS.filter((s) => s.lat !== null && s.lng !== null);
  const lats = validStops.map((s) => s.lat as number);
  const lngs = validStops.map((s) => s.lng as number);
  const minLat = Math.min(...lats) - 0.004;
  const maxLat = Math.max(...lats) + 0.004;
  const minLng = Math.min(...lngs) - 0.005;
  const maxLng = Math.max(...lngs) + 0.005;
  const proj = (lat: number, lng: number) => ({
    x: ((lng - minLng) / (maxLng - minLng)) * 180 + 10,
    y: (1 - (lat - minLat) / (maxLat - minLat)) * 120 + 10,
  });
  const userPt = activeCoords ? proj(activeCoords.lat, activeCoords.lng) : proj(19.8809, 75.3168);
  const destPt = proj(targetWp.lat, targetWp.lng);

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
          AR Camera + Map
        </button>
        <button
          type="button"
          class={`btn ${mode === "bus" ? "btn-primary" : ""}`}
          onClick={() => setMode("bus")}
        >
          {t(lang, "camModeBus")}
        </button>
      </div>

      {/* Fused AR Camera + Glowing Path + Picture-in-Picture Live Map */}
      <div
        class="camera-box"
        style={{
          minHeight: mapExpanded ? "440px" : "380px",
          background:
            "linear-gradient(180deg, #0b1c2e 0%, #102a43 42%, #1d3549 50%, #0f172a 100%)",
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
            height: mapExpanded ? "440px" : "380px",
            opacity: mapExpanded ? 0.35 : 1,
          }}
        />

        {/* AR 60fps Perspective Ribbon & Animated Chevrons */}
        {mode === "arrow" && !mapExpanded && (
          <canvas
            ref={hudCanvasRef}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              pointerEvents: "none",
            }}
            aria-hidden="true"
          />
        )}

        {/* Top AR Signpost Banner */}
        {mode === "arrow" && !mapExpanded && (
          <div
            style={{
              position: "absolute",
              top: "12px",
              left: "12px",
              right: "12px",
              background: "rgba(10, 26, 44, 0.86)",
              border: "2px solid #38bdf8",
              borderRadius: "14px",
              padding: "10px 14px",
              color: "#fff",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
            }}
          >
            <div>
              <div style={{ fontSize: "1.08rem", fontWeight: 800, color: "#4ade80" }}>
                {turnText}
              </div>
              <div style={{ fontSize: "0.82rem", color: "#cbd5e1" }}>
                {pickLoc(targetWp.label, lang)}
              </div>
            </div>
            <div style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
              <div style={{ fontSize: "1.25rem", fontWeight: 900 }}>
                {distanceM !== null ? `${distanceM} m` : "GPS"}
              </div>
              <div style={{ fontSize: "0.72rem", color: "#94a3b8" }}>
                {heading !== null ? `${heading}°` : "auto"}
              </div>
            </div>
          </div>
        )}

        {/* Fused Live Radar Mini-Map (Tap to expand!) */}
        {mode === "arrow" && (
          <button
            type="button"
            onClick={() => setMapExpanded((v) => !v)}
            aria-label={mapExpanded ? "Collapse map" : "Expand live map"}
            style={{
              position: "absolute",
              right: "10px",
              bottom: "10px",
              width: mapExpanded ? "calc(100% - 20px)" : "136px",
              height: mapExpanded ? "calc(100% - 20px)" : "96px",
              borderRadius: "14px",
              border: "2px solid #38bdf8",
              background: "rgba(11, 25, 40, 0.92)",
              padding: "4px",
              overflow: "hidden",
              zIndex: 5,
            }}
          >
            <svg viewBox="0 0 200 140" style={{ width: "100%", height: "100%", display: "block" }}>
              {/* Route glowing line */}
              <line
                x1={userPt.x}
                y1={userPt.y}
                x2={destPt.x}
                y2={destPt.y}
                stroke="#38bdf8"
                stroke-width={mapExpanded ? "5" : "4"}
                stroke-dasharray="6 4"
                stroke-linecap="round"
              />
              {/* City stops */}
              {validStops.map((s) => {
                const pt = proj(s.lat as number, s.lng as number);
                return (
                  <g key={s.id}>
                    <circle cx={pt.x} cy={pt.y} r={mapExpanded ? 4 : 2.6} fill="#94a3b8" />
                    {mapExpanded && (
                      <text x={pt.x} y={pt.y - 7} font-size="7.5" fill="#e2e8f0" text-anchor="middle" font-weight="700">
                        {s.name.en.split(" ")[0]}
                      </text>
                    )}
                  </g>
                );
              })}
              {/* Destination pin */}
              <circle cx={destPt.x} cy={destPt.y} r={mapExpanded ? 7 : 5} fill="#22c55e" stroke="#fff" stroke-width="2" />
              {/* User position + directional cone */}
              <g transform={`translate(${userPt.x},${userPt.y}) rotate(${heading ?? bearing})`}>
                <path d="M0 0 L-10 -20 L10 -20 Z" fill="rgba(56,189,248,0.45)" />
                <circle cx="0" cy="0" r={mapExpanded ? 6 : 4.5} fill="#38bdf8" stroke="#fff" stroke-width="2" />
              </g>
            </svg>
            <span
              style={{
                position: "absolute",
                top: "4px",
                left: "6px",
                fontSize: "0.66rem",
                fontWeight: 700,
                color: "#e2e8f0",
                background: "rgba(0,0,0,0.55)",
                padding: "1px 5px",
                borderRadius: "6px",
              }}
            >
              {mapExpanded ? "Tap to shrink" : "Map ↗"}
            </span>
          </button>
        )}

        {/* Camera Launch CTA */}
        {!camActive && !mapExpanded && (
          <div style={{ textAlign: "center", color: "#ffffff", padding: "18px", zIndex: 3, marginTop: mode === "arrow" ? "64px" : 0 }}>
            <button type="button" class="btn btn-accent" onClick={startCamera}>
              <IconCamera size={22} />
              <span>{t(lang, "camStart")}</span>
            </button>
            {camError && (
              <p style={{ margin: "10px 0 0", fontSize: "0.82rem", color: "#fde68a" }}>
                {camError}
              </p>
            )}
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
            <button type="button" class="btn" onClick={() => setMapExpanded((v) => !v)}>
              <IconMap size={20} />
              <span>{mapExpanded ? "AR Camera" : "Full Map"}</span>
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

      {mode === "arrow" && (
        <div class="card">
          <p class="heading-md">{pickLoc(targetWp.instruction, lang)}</p>
          <p class="muted" style={{ fontSize: "0.82rem", marginTop: "6px" }}>
            Outdoor GPS + compass AR-style path overlay (for indoor stations use QR signs).{" "}
            {(!coords || heading === null) && t(lang, "camCalibrate")}
          </p>
        </div>
      )}

      {mode === "bus" && busResult && (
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
