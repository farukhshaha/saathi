import type { BarrierReport, RiderProfile } from "../types/transit";

export interface ProfileWeights {
  walk: number;
  transfer: number;
  wait: number;
  barrier: number;
  unknownAccess: number;
  fare: number;
  duration: number;
}

export const PROFILE_WEIGHTS: Record<RiderProfile, ProfileWeights> = {
  senior: {
    walk: 0.22,
    transfer: 34,
    wait: 0.9,
    barrier: 28,
    unknownAccess: 10,
    fare: 0.25,
    duration: 0.55,
  },
  wheelchair: {
    walk: 0.35,
    transfer: 45,
    wait: 1.0,
    barrier: 60,
    unknownAccess: 24,
    fare: 0.2,
    duration: 0.45,
  },
  low_vision: {
    walk: 0.28,
    transfer: 42,
    wait: 0.85,
    barrier: 40,
    unknownAccess: 18,
    fare: 0.25,
    duration: 0.5,
  },
  student: {
    walk: 0.02,
    transfer: 6,
    wait: 0.35,
    barrier: 4,
    unknownAccess: 0,
    fare: 3.4,
    duration: 0.35,
  },
  newcomer: {
    walk: 0.14,
    transfer: 32,
    wait: 0.8,
    barrier: 18,
    unknownAccess: 12,
    fare: 0.35,
    duration: 0.7,
  },
};

export interface ScoreInput {
  walkMeters: number;
  transfers: number;
  waitMin: number | null;
  fareInr: number | null;
  durationMin: number | null;
  barriers: BarrierReport[];
  unknownAccessCount: number;
}

export function computePenalty(input: ScoreInput, profile: RiderProfile): number {
  const w = PROFILE_WEIGHTS[profile];
  const wait = input.waitMin ?? 15;
  const fare = input.fareInr ?? 25;
  const duration = input.durationMin ?? 30;
  const activeBarriers = input.barriers.length;
  return Math.round(
    w.walk * input.walkMeters +
      w.transfer * input.transfers +
      w.wait * wait +
      w.barrier * activeBarriers +
      w.unknownAccess * input.unknownAccessCount +
      w.fare * fare +
      w.duration * duration
  );
}

export function penaltyToComfortScore(penalty: number): number {
  // Maps typical penalty [10..180] smoothly into [25..96]
  const raw = Math.round(100 - penalty * 0.38);
  return Math.max(20, Math.min(96, raw));
}
