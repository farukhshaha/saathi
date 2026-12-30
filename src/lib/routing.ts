import { haversineMeters } from "./geo";
import { formatDistance } from "./format";
import type { Stop } from "../types/transit";

export interface RouteManeuver {
  lat: number;
  lng: number;
  instruction: string;
  distanceM: number;
  type: string;
  modifier?: string;
}

export interface StreetRouteResult {
  source: "osrm" | "straight";
  coords: Array<[number, number]>; // [lat, lng]
  distanceM: number;
  durationSec: number;
  maneuvers: RouteManeuver[];
}

const memCache = new Map<string, StreetRouteResult>();

function formatManeuver(step: {
  maneuver?: { type?: string; modifier?: string };
  name?: string;
  distance?: number;
}): string {
  const type = step.maneuver?.type ?? "continue";
  const mod = step.maneuver?.modifier ? ` ${step.maneuver.modifier}` : "";
  const road = step.name ? ` onto ${step.name}` : "";
  const dist = Math.round(step.distance ?? 0);
  const dStr = formatDistance(dist);
  if (type === "depart") return `Start${mod}${road} (${dStr})`;
  if (type === "arrive") return `Arrive at destination`;
  if (type === "turn") return `Turn${mod}${road} (${dStr})`;
  return `Continue${mod}${road} (${dStr})`;
}

/**
 * Fetches real street-following walking/driving geometry & turn steps from OSRM (free, no key).
 * Falls back cleanly to direct line if offline or unreachable.
 */
export async function fetchStreetRoute(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  profile: "foot" | "driving" = "foot"
): Promise<StreetRouteResult> {
  const key = `${profile}:${from.lat.toFixed(4)},${from.lng.toFixed(4)}->${to.lat.toFixed(4)},${to.lng.toFixed(4)}`;
  const cached = memCache.get(key);
  if (cached) return cached;

  const fallback: StreetRouteResult = {
    source: "straight",
    coords: [
      [from.lat, from.lng],
      [to.lat, to.lng],
    ],
    distanceM: Math.round(haversineMeters(from.lat, from.lng, to.lat, to.lng)),
    durationSec: Math.round(haversineMeters(from.lat, from.lng, to.lat, to.lng) / (profile === "foot" ? 1.2 : 7)),
    maneuvers: [
      {
        lat: to.lat,
        lng: to.lng,
        instruction: `Head directly toward destination (${formatDistance(haversineMeters(from.lat, from.lng, to.lat, to.lng))})`,
        distanceM: Math.round(haversineMeters(from.lat, from.lng, to.lat, to.lng)),
        type: "depart",
      },
    ],
  };

  if (typeof navigator !== "undefined" && !navigator.onLine) return fallback;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url = `https://router.project-osrm.org/route/v1/${profile}/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return fallback;
    const json = (await res.json()) as {
      routes?: Array<{
        distance: number;
        duration: number;
        geometry: { coordinates: Array<[number, number]> };
        legs?: Array<{
          steps?: Array<{
            distance: number;
            name: string;
            maneuver?: { location?: [number, number]; type?: string; modifier?: string };
          }>;
        }>;
      }>;
    };
    const r = json.routes?.[0];
    if (!r || !r.geometry?.coordinates?.length) return fallback;

    const coords: Array<[number, number]> = r.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    const rawSteps = r.legs?.[0]?.steps ?? [];
    const maneuvers: RouteManeuver[] = rawSteps
      .filter((s) => s.maneuver?.location)
      .map((s) => ({
        lng: s.maneuver!.location![0],
        lat: s.maneuver!.location![1],
        instruction: formatManeuver(s),
        distanceM: Math.round(s.distance ?? 0),
        type: s.maneuver?.type ?? "continue",
        modifier: s.maneuver?.modifier,
      }));

    const out: StreetRouteResult = {
      source: "osrm",
      coords,
      distanceM: Math.round(r.distance),
      durationSec: Math.round(r.duration),
      maneuvers: maneuvers.length > 0 ? maneuvers : fallback.maneuvers,
    };
    memCache.set(key, out);
    return out;
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

export function findNearestStop(
  lat: number,
  lng: number,
  stops: Stop[]
): { stop: Stop; distanceM: number } | null {
  let best: { stop: Stop; distanceM: number } | null = null;
  for (const s of stops) {
    if (s.lat === null || s.lng === null) continue;
    const d = Math.round(haversineMeters(lat, lng, s.lat, s.lng));
    if (!best || d < best.distanceM) best = { stop: s, distanceM: d };
  }
  return best;
}
