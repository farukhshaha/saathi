import { useEffect, useRef, useState } from "preact/hooks";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { STOPS, STOP_BY_ID } from "../data";
import { pickLoc } from "../i18n";
import { fetchStreetRoute, findNearestStop, type StreetRouteResult } from "../lib/routing";
import type { Lang } from "../types/transit";

export interface LiveStreetMapProps {
  originStopId?: string;
  destinationStopId?: string;
  userCoords?: { lat: number; lng: number; accuracy?: number } | null;
  routeMode?: "foot" | "driving";
  height?: number;
  lang: Lang;
  onSelectOriginStop?: (stopId: string) => void;
  onRouteLoaded?: (route: StreetRouteResult) => void;
}

/**
 * Lazy-loaded interactive OpenStreetMap (Leaflet) with Uber-style live GPS dot,
 * real OSRM street-level polyline, nearest stop locator, and city stop pins.
 */
export default function LiveStreetMap({
  originStopId,
  destinationStopId,
  userCoords,
  routeMode = "foot",
  height = 300,
  lang,
  onSelectOriginStop,
  onRouteLoaded,
}: LiveStreetMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const routeLayerRef = useRef<L.Polyline | null>(null);
  const userLayerRef = useRef<L.LayerGroup | null>(null);
  const [routeMeta, setRouteMeta] = useState<{ dist: number; min: number; src: string } | null>(null);
  const [livePos, setLivePos] = useState<{ lat: number; lng: number; accuracy?: number } | null>(
    userCoords ?? null
  );
  const [nearestInfo, setNearestInfo] = useState<string | null>(null);

  useEffect(() => {
    if (userCoords) setLivePos(userCoords);
  }, [userCoords?.lat, userCoords?.lng]);

  // Initialize Leaflet map ONCE
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const orig = originStopId ? STOP_BY_ID[originStopId] : undefined;
    const centerLat = orig?.lat ?? 19.8809;
    const centerLng = orig?.lng ?? 75.3168;

    const map = L.map(el, {
      zoomControl: true,
      attributionControl: true,
    }).setView([centerLat, centerLng], 14);

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "© OpenStreetMap",
    }).addTo(map);

    // Add all real Chhatrapati Sambhajinagar transit stop pins
    for (const s of STOPS) {
      if (s.lat === null || s.lng === null) continue;
      const isOrig = s.id === originStopId;
      const isDest = s.id === destinationStopId;
      const color = isDest ? "#dc2626" : isOrig ? "#16a34a" : "#0b4f7a";
      const radius = isOrig || isDest ? 9 : 6;
      const marker = L.circleMarker([s.lat, s.lng], {
        radius,
        fillColor: color,
        color: "#ffffff",
        weight: 2.5,
        fillOpacity: 1,
      }).addTo(map);

      const label = pickLoc(s.name, lang);
      marker.bindPopup(
        `<div style="font-size:14px;line-height:1.3"><strong>${label}</strong><br/>${
          isDest ? "Destination" : isOrig ? "Boarding stop" : "Transit stop"
        }${onSelectOriginStop ? `<br/><small>Tap below to pick</small>` : ""}</div>`
      );
      if (onSelectOriginStop && !isDest) {
        marker.on("click", () => onSelectOriginStop(s.id));
      }
    }

    userLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      routeLayerRef.current = null;
      userLayerRef.current = null;
    };
  }, []);

  // Update pulsing blue Uber-style user location marker
  useEffect(() => {
    const grp = userLayerRef.current;
    if (!grp || !livePos) return;
    grp.clearLayers();
    if (livePos.accuracy && livePos.accuracy < 300) {
      L.circle([livePos.lat, livePos.lng], {
        radius: livePos.accuracy,
        color: "#0284c7",
        weight: 1,
        fillColor: "#38bdf8",
        fillOpacity: 0.18,
      }).addTo(grp);
    }
    L.circleMarker([livePos.lat, livePos.lng], {
      radius: 8,
      color: "#ffffff",
      weight: 3,
      fillColor: "#0284c7",
      fillOpacity: 1,
    })
      .bindPopup("<strong>You are here</strong>")
      .addTo(grp);
  }, [livePos?.lat, livePos?.lng, livePos?.accuracy]);

  // Fetch & render real OSRM street-following route polyline
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const orig = originStopId ? STOP_BY_ID[originStopId] : undefined;
    const dest = destinationStopId ? STOP_BY_ID[destinationStopId] : undefined;
    const fromPt =
      livePos ?? (orig?.lat && orig?.lng ? { lat: orig.lat, lng: orig.lng } : null);
    const toPt = dest?.lat && dest?.lng ? { lat: dest.lat, lng: dest.lng } : null;
    if (!fromPt || !toPt) return;

    let cancelled = false;
    fetchStreetRoute(fromPt, toPt, routeMode).then((res) => {
      if (cancelled || !mapRef.current) return;
      if (routeLayerRef.current) routeLayerRef.current.remove();
      const poly = L.polyline(res.coords, {
        color: routeMode === "foot" ? "#0284c7" : "#15803d",
        weight: 6,
        opacity: 0.9,
        dashArray: routeMode === "foot" ? "10 8" : undefined,
        lineCap: "round",
        lineJoin: "round",
      }).addTo(mapRef.current);
      routeLayerRef.current = poly;
      mapRef.current.fitBounds(poly.getBounds(), { padding: [36, 36], maxZoom: 16 });
      setRouteMeta({
        dist: res.distanceM,
        min: Math.max(1, Math.round(res.durationSec / 60)),
        src: res.source === "osrm" ? "Live OSM Street Path" : "Offline Straight Path",
      });
      onRouteLoaded?.(res);
    });

    return () => {
      cancelled = true;
    };
  }, [originStopId, destinationStopId, routeMode, livePos?.lat, livePos?.lng]);

  const locateMe = () => {
    if (!("geolocation" in navigator)) {
      setNearestInfo("GPS unavailable on this device.");
      return;
    }
    setNearestInfo("Finding your GPS location…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const pt = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        };
        setLivePos(pt);
        mapRef.current?.setView([pt.lat, pt.lng], 16);
        const nearest = findNearestStop(pt.lat, pt.lng, STOPS);
        if (nearest) {
          setNearestInfo(
            `Nearest stop: ${pickLoc(nearest.stop.name, lang)} (${nearest.distanceM} m away)`
          );
          onSelectOriginStop?.(nearest.stop.id);
        }
      },
      () => {
        setNearestInfo("Location permission blocked — allow GPS to locate nearest stop.");
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  return (
    <div class="card" style={{ padding: "8px", overflow: "hidden" }}>
      <div
        ref={containerRef}
        style={{
          width: "100%",
          height: `${height}px`,
          borderRadius: "12px",
          zIndex: 1,
          background: "#e3edf5",
        }}
        aria-label="Interactive OpenStreetMap route map"
      />
      <div
        class="row-between"
        style={{ marginTop: "8px", gap: "8px", flexWrap: "wrap", fontSize: "0.82rem" }}
      >
        <button
          type="button"
          class="btn btn-primary"
          style={{ minHeight: "42px", padding: "6px 12px", fontSize: "0.84rem" }}
          onClick={locateMe}
        >
          Find My Nearest Stop (GPS)
        </button>
        {routeMeta && (
          <span class="badge badge-reported tabular">
            {routeMeta.dist >= 1000
              ? `${(routeMeta.dist / 1000).toFixed(1)} km`
              : `${routeMeta.dist} m`}{" "}
            · ~{routeMeta.min} min ({routeMeta.src})
          </span>
        )}
      </div>
      {nearestInfo && (
        <p class="badge badge-verified" style={{ marginTop: "6px" }} role="status">
          {nearestInfo}
        </p>
      )}
    </div>
  );
}
