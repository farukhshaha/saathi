import stopsRaw from "./stops.json";
import routesRaw from "./routes.json";
import destinationsRaw from "./destinations.json";
import sampleBarriersRaw from "./barriers-sample.json";
import demoWalkRaw from "./demo-walk.json";
import autoFaresRaw from "./auto-fares.json";
import type {
  AutoFareEstimate,
  BarrierReport,
  Destination,
  Route,
  Stop,
  WalkWaypoint,
} from "../types/transit";

export const STOPS = stopsRaw as Stop[];
export const ROUTES = routesRaw as Route[];
export const DESTINATIONS = destinationsRaw as Destination[];
export const SAMPLE_BARRIERS = sampleBarriersRaw as BarrierReport[];
export const DEMO_WALK = demoWalkRaw as WalkWaypoint[];
export const AUTO_FARES = autoFaresRaw as AutoFareEstimate[];

export function lookupAutoFare(fromStopId: string, toStopId: string): AutoFareEstimate | null {
  return (
    AUTO_FARES.find(
      (f) =>
        (f.fromStopId === fromStopId && f.toStopId === toStopId) ||
        (f.fromStopId === toStopId && f.toStopId === fromStopId)
    ) ?? null
  );
}

export const STOP_BY_ID: Record<string, Stop> = Object.fromEntries(
  STOPS.map((s) => [s.id, s])
);

export const ROUTE_BY_ID: Record<string, Route> = Object.fromEntries(
  ROUTES.map((r) => [r.id, r])
);

export const DEST_BY_ID: Record<string, Destination> = Object.fromEntries(
  DESTINATIONS.map((d) => [d.id, d])
);

export function matchDestinationByQuery(query: string): Destination | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  for (const d of DESTINATIONS) {
    const hay = [
      d.name.en,
      d.name.mr,
      d.name.hi,
      ...d.keywords,
    ]
      .join(" ")
      .toLowerCase();
    if (d.keywords.some((kw) => q.includes(kw.toLowerCase()))) return d;
    if (hay.includes(q)) return d;
  }
  return null;
}
