import type { BarrierReport, JourneyOption, RiderProfile } from "../types/transit";
import { findAndRankRoutes } from "./routeFinder";

export function replanAfterMissedBus(
  currentOption: JourneyOption,
  profile: RiderProfile,
  barriers: BarrierReport[]
): JourneyOption | null {
  const exclude = currentOption.routeId ? [currentOption.routeId] : [];
  const nextOptions = findAndRankRoutes({
    originStopId: currentOption.originStopId,
    destinationStopId: currentOption.destinationStopId,
    profile,
    barriers,
    excludeRouteIds: exclude,
    now: new Date(),
  });
  // Return easiest available alternative (usually another bus corridor or door-to-door auto)
  return nextOptions[0] ?? null;
}
