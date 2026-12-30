import { useEffect } from "preact/hooks";
import { STOPS, STOP_BY_ID } from "../data";
import { pickLoc } from "../i18n";
import type { JourneyOption, Lang } from "../types/transit";

/**
 * Ultra-lightweight lazy-loaded SVG corridor diagram (works 100% offline, zero Leaflet bundle cost!).
 * Uses real lat/lng projected cleanly inside SVG viewBox.
 */
export default function SimpleCorridorMap({
  option,
  lang,
}: {
  option: JourneyOption;
  lang: Lang;
}) {
  const coords = STOPS.filter((s) => s.lat !== null && s.lng !== null);
  const lats = coords.map((s) => s.lat as number);
  const lngs = coords.map((s) => s.lng as number);
  const minLat = Math.min(...lats) - 0.005;
  const maxLat = Math.max(...lats) + 0.005;
  const minLng = Math.min(...lngs) - 0.006;
  const maxLng = Math.max(...lngs) + 0.006;

  const project = (lat: number, lng: number) => {
    const x = ((lng - minLng) / (maxLng - minLng)) * 320 + 20;
    const y = (1 - (lat - minLat) / (maxLat - minLat)) * 180 + 20;
    return { x, y };
  };

  const origin = STOP_BY_ID[option.originStopId];
  const dest = STOP_BY_ID[option.destinationStopId];

  useEffect(() => {
    // placeholder for future interactive pan/zoom
  }, []);

  return (
    <div class="card" style={{ padding: "12px" }}>
      <svg
        viewBox="0 0 360 220"
        style={{ width: "100%", height: "auto", display: "block", background: "#f7fbff", borderRadius: "12px" }}
        role="img"
        aria-label="Simplified offline route map for Chhatrapati Sambhajinagar"
      >
        {/* Route line between origin & destination */}
        {origin?.lat && origin?.lng && dest?.lat && dest?.lng && (
          <line
            x1={project(origin.lat, origin.lng).x}
            y1={project(origin.lat, origin.lng).y}
            x2={project(dest.lat, dest.lng).x}
            y2={project(dest.lat, dest.lng).y}
            stroke="#0b4f7a"
            stroke-width="5"
            stroke-dasharray={option.routeId ? undefined : "8 6"}
            stroke-linecap="round"
          />
        )}
        {/* All stops */}
        {coords.map((s) => {
          const p = project(s.lat as number, s.lng as number);
          const isOrigin = s.id === option.originStopId;
          const isDest = s.id === option.destinationStopId;
          const r = isOrigin || isDest ? 9 : 4.5;
          const fill = isOrigin ? "#15803d" : isDest ? "#b91c1c" : "#64748b";
          return (
            <g key={s.id}>
              <circle cx={p.x} cy={p.y} r={r} fill={fill} stroke="#ffffff" stroke-width="2" />
              {(isOrigin || isDest) && (
                <text
                  x={Math.min(Math.max(p.x, 50), 310)}
                  y={p.y < 38 ? p.y + 22 : p.y - 14}
                  text-anchor="middle"
                  font-size="11"
                  font-weight="700"
                  fill="#0a2a43"
                >
                  {pickLoc(s.name, lang)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <p class="muted" style={{ fontSize: "0.78rem", marginTop: "8px" }}>
        Offline schematic corridor (sourced coordinates). OpenStreetMap link: {" "}
        {dest?.lat && dest?.lng ? (
          <a
            href={`https://www.openstreetmap.org/?mlat=${dest.lat}&mlon=${dest.lng}#map=15/${dest.lat}/${dest.lng}`}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: "var(--primary)", fontWeight: 700 }}
          >
            OSM ↗
          </a>
        ) : (
          "Not known"
        )}
      </p>
    </div>
  );
}
