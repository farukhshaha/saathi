export type Lang = "mr" | "hi" | "en";
export type Provenance = "verified" | "reported" | "estimated" | "unknown";
export type RiderProfile = "senior" | "wheelchair" | "low_vision" | "student" | "newcomer";
export type TextSize = "normal" | "large" | "xl";

export interface LocalizedText {
  mr: string;
  hi: string;
  en: string;
}

export interface Stop {
  id: string;
  name: LocalizedText;
  lat: number | null;
  lng: number | null;
  wheelchairAccessible: "yes" | "no" | "unknown";
  hasShelter: "yes" | "no" | "unknown";
  provenance: Provenance;
  source: string;
  updatedAt: string;
}

export interface Route {
  id: string;
  number: string;
  operator: "Smart City Bus" | "MSRTC" | "Indian Railways";
  name: LocalizedText;
  stopIds: string[];
  firstBus: string | null;
  lastBus: string | null;
  frequencyMin: number | null;
  fareInr: number | null;
  avgTravelMin: number | null;
  provenance: Provenance;
  source: string;
  updatedAt: string;
}

export interface Destination {
  id: string;
  name: LocalizedText;
  nearestStopId: string;
  shortcut?: "home" | "hospital" | "family";
  keywords: string[];
  provenance: Provenance;
  source: string;
  updatedAt: string;
}

export interface AutoFareEstimate {
  fromStopId: string;
  toStopId: string;
  fareInr: number | null;
  distanceKm: number | null;
  durationMin: number | null;
  provenance: Provenance;
  source: string;
  updatedAt: string;
}

export type BarrierKind =
  | "broken_footpath"
  | "ramp_blocked"
  | "no_shelter"
  | "bus_late"
  | "crowded";

export interface BarrierReport {
  id: string;
  stopId: string;
  kind: BarrierKind;
  note: string;
  createdAt: string;
  isSample: boolean;
  syncStatus?: "synced" | "pending";
}

export interface WalkWaypoint {
  id: string;
  label: LocalizedText;
  instruction: LocalizedText;
  lat: number;
  lng: number;
}

export interface JourneyStep {
  id: string;
  kind: "walk" | "wait" | "board" | "ride" | "transfer" | "arrive";
  instruction: LocalizedText;
  stopId?: string;
  routeNumber?: string;
  fareInr?: number | null;
  durationMin?: number | null;
  walkMeters?: number;
  showTrafficWarning?: boolean;
  showDriverCard?: boolean;
  showBusCheck?: boolean;
}

export interface JourneyOption {
  id: string;
  label: "easiest" | "cheapest" | "fastest";
  modeSummary: string;
  routeId: string | null;
  routeNumber: string | null;
  originStopId: string;
  destinationStopId: string;
  durationMin: number | null;
  fareInr: number | null;
  walkMeters: number;
  transfers: number;
  waitMin: number | null;
  nextBusInMin?: number | null;
  nextBusText?: string;
  boardingPoint?: string;
  helplineNumber?: string;
  helplineTel?: string;
  googleMapsUrl?: string;
  lastBus: string | null;
  lastBusWarning: boolean;
  comfortScore: number; // 0..100 higher = easier
  penalty: number;
  why: LocalizedText;
  provenance: Provenance;
  source: string;
  updatedAt: string;
  barriers: BarrierReport[];
  steps: JourneyStep[];
  aiExplanation?: string;
}

export interface ToolTraceEntry {
  tool: string;
  args: Record<string, unknown>;
  resultSummary: string;
  timestamp: string;
}

export interface SavedTrip {
  id: string;
  originStopId: string;
  destinationId: string;
  destinationName: LocalizedText;
  profile: RiderProfile;
  option: JourneyOption;
  savedAt: string;
}

export interface UserPrefs {
  lang: Lang;
  profile: RiderProfile;
  textSize: TextSize;
  highContrast: boolean;
  maxWalkMeters: number;
  voiceEnabled: boolean;
  preferredVoice: string;
  originStopId: string;
  familyPhone: string;
}
