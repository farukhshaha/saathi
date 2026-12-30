import type {
  BarrierReport,
  JourneyOption,
  Lang,
  RiderProfile,
  ToolTraceEntry,
} from "../types/transit";

async function postJson<T>(url: string, body: unknown, timeoutMs = 9000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export interface LocateResponse {
  ok: boolean;
  lat: number;
  lng: number;
  placeLabel: string;
  nearestStop: {
    id: string;
    name: { mr: string; hi: string; en: string };
    distanceM: number;
    direction: string;
    walkMin: number;
  } | null;
  nearestBusHub: {
    id: string;
    name: { mr: string; hi: string; en: string };
    distanceM: number;
    direction: string;
  } | null;
  nearestRail: {
    id: string;
    name: { mr: string; hi: string; en: string };
    distanceM: number;
    direction: string;
  } | null;
  exitGuidance: string;
}

export async function locateUser(payload: {
  lat: number;
  lng: number;
  lang: Lang;
}): Promise<LocateResponse> {
  return postJson<LocateResponse>("/api/locate", payload, 7000);
}

export interface UnderstandResponse {
  mode: "gemini" | "fallback";
  destinationId: string | null;
  destinationName?: { mr: string; hi: string; en: string };
  profile: RiderProfile | null;
  transcript: string | null;
  explanation: string | null;
  toolTrace: ToolTraceEntry[];
  options?: JourneyOption[];
}

export async function understandRequest(payload: {
  text?: string;
  audioBase64?: string;
  audioMimeType?: string;
  originStopId: string;
  detectedPlace?: string;
  userLat?: number;
  userLng?: number;
  profile: RiderProfile;
  lang: Lang;
}): Promise<UnderstandResponse> {
  return postJson<UnderstandResponse>("/api/understand", payload, 22000);
}

export async function checkBusBoard(payload: {
  imageBase64: string;
  expectedRouteNumber: string;
  destinationName: string;
  lang: Lang;
}): Promise<{
  mode: "gemini" | "fallback";
  isMatch: boolean | null;
  detectedText: string;
  spokenAnswer: string;
}> {
  return postJson("/api/check-bus", payload, 12000);
}

export async function submitBarrierReport(
  report: BarrierReport
): Promise<{ ok: boolean }> {
  return postJson("/api/reports", report, 6000);
}

export async function fetchBarrierReports(): Promise<BarrierReport[]> {
  try {
    const res = await fetch("/api/reports");
    if (!res.ok) return [];
    const data = (await res.json()) as { reports?: BarrierReport[] };
    return data.reports ?? [];
  } catch {
    return [];
  }
}

export async function createShareLink(payload: {
  routeSummary: string;
  destinationName: string;
  currentStep: string;
  arrived: boolean;
}): Promise<{ token: string; shareUrl: string; expiresAt?: string }> {
  return postJson("/api/share", payload, 6000);
}

export async function patchShareLink(payload: {
  token: string;
  currentStep?: string;
  arrived?: boolean;
  routeSummary?: string;
}): Promise<boolean> {
  try {
    const res = await fetch("/api/share", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function submitTripFeedback(payload: {
  id: string;
  stopId: string;
  rating: "easy" | "okay" | "hard";
  profile: string;
}): Promise<boolean> {
  try {
    await postJson("/api/feedback", payload, 5000);
    return true;
  } catch {
    return false;
  }
}

export interface AnalyticsSummary {
  totalReports: number;
  sampleReports: number;
  liveReports: number;
  byStop: Record<
    string,
    { total: number; sampleCount: number; liveCount: number; kinds: Record<string, number> }
  >;
  ratings: { easy: number; okay: number; hard: number };
  activeShareCount: number;
}

export async function fetchAnalytics(): Promise<AnalyticsSummary | null> {
  try {
    const res = await fetch("/api/analytics");
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export interface GroupMemberClient {
  id: string;
  name: string;
  role: "traveler" | "monitor";
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  status: string;
  updatedAt: string;
}

export interface GroupRoomClient {
  code: string;
  name: string;
  destinationName: string;
  destinationLat: number | null;
  destinationLng: number | null;
  destinationUpdatedBy?: string;
  destinationUpdatedAt?: string;
  members: GroupMemberClient[];
  travelerCount: number;
  monitoringCount: number;
  monitorNames: string[];
  shareUrl: string;
  expiresAt: string;
  memberId?: string;
}

export async function searchPlaceApi(payload: {
  query: string;
  userLat?: number | null;
  userLng?: number | null;
}): Promise<{ ok: boolean; place: { name: string; lat: number; lng: number; address: string } | null }> {
  return postJson("/api/search-place", payload, 7000);
}

export async function createGroupApi(payload: {
  name: string;
  destinationName: string;
  destinationLat?: number | null;
  destinationLng?: number | null;
  memberName: string;
  role: "traveler" | "monitor";
  lat?: number | null;
  lng?: number | null;
}): Promise<GroupRoomClient> {
  return postJson<GroupRoomClient>("/api/group", payload, 8000);
}

export async function joinGroupApi(payload: {
  code: string;
  memberName: string;
  role: "traveler" | "monitor";
  lat?: number | null;
  lng?: number | null;
}): Promise<GroupRoomClient> {
  return postJson<GroupRoomClient>("/api/group/join", payload, 8000);
}

export async function updateGroupLocationApi(payload: {
  code: string;
  memberId: string;
  memberName?: string;
  role?: "traveler" | "monitor";
  lat: number | null;
  lng: number | null;
  accuracy?: number | null;
  status?: string;
}): Promise<GroupRoomClient | null> {
  try {
    return await postJson<GroupRoomClient>("/api/group/location", payload, 6000);
  } catch {
    return null;
  }
}

export async function updateGroupDestinationApi(payload: {
  code: string;
  destinationName: string;
  destinationLat: number | null;
  destinationLng: number | null;
  updatedBy: string;
}): Promise<GroupRoomClient> {
  return postJson<GroupRoomClient>("/api/group/destination", payload, 8000);
}

export async function leaveGroupApi(code: string, memberId: string): Promise<void> {
  try {
    await postJson("/api/group/leave", { code, memberId }, 5000);
  } catch {
    // ignore
  }
}

export async function fetchGroupApi(code: string): Promise<GroupRoomClient | null> {
  try {
    const res = await fetch(`/api/group?code=${encodeURIComponent(code)}`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function getLiveToken(payload: {
  lang: Lang;
  profile: RiderProfile;
}): Promise<{
  interactionId: string;
  authToken: string;
  model: string;
}> {
  return postJson("/api/live-token", payload, 10000);
}

export async function fetchApiStatus(): Promise<{
  geminiConfigured: boolean;
  models: { understand: string; vision: string; tts: string; live: string };
  cachedAudioCount: number;
  groupStorage?: "netlify-blobs" | "local-file";
} | null> {
  try {
    const res = await fetch("/api/status");
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export interface VoiceOption {
  name: string;
  label?: string;
  languageCode: string;
  accent?: string;
  gender?: string;
  persona?: string;
}

export async function fetchVoices(lang: Lang): Promise<{
  mode: "gemini" | "fallback";
  voices: VoiceOption[];
}> {
  try {
    const res = await fetch(`/api/voices?lang=${encodeURIComponent(lang)}`);
    if (!res.ok) return { mode: "fallback", voices: [] };
    return await res.json();
  } catch {
    return { mode: "fallback", voices: [] };
  }
}

export async function synthesizeSpeech(payload: {
  text: string;
  lang: Lang;
  voice?: string;
}): Promise<{
  mode: "gemini" | "fallback";
  cached?: boolean;
  voice?: string;
  mimeType?: string;
  audioBase64?: string;
}> {
  return postJson("/api/tts", payload, 11000);
}
