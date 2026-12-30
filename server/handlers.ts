import { GoogleGenAI, Type, type FunctionDeclaration } from "@google/genai";
import crypto from "node:crypto";
import { DESTINATIONS, DEST_BY_ID, STOPS, isValidCatalogMatch, matchDestinationByQuery } from "../src/data";
import directoryRaw from "../src/data/directory.json";
import { findAndRankRoutes } from "../src/engine/routeFinder";
import {
  buildIntercityJourneyOptions,
  findNearestOfKind,
  matchIntercityTarget,
} from "../src/lib/intercity";
import { formatDistance, formatDuration } from "../src/lib/format";
import type { BarrierKind, BarrierReport, Lang, RiderProfile, ToolTraceEntry } from "../src/types/transit";
import {
  createGroupRoomDb,
  getGroupRoomDb,
  getGroupStorageBackend,
  joinGroupRoomDb,
  leaveGroupRoomDb,
  normalizeGroupCode,
  updateGroupDestinationDb,
  updateGroupMemberLocationDb,
  type GroupMember,
  type GroupRole,
  type GroupRoom,
} from "./groupDb";
import {
  createShareRecord,
  getAnalyticsSummary,
  getShareRecord,
  listReports,
  recordFeedback,
  updateShareRecord,
  upsertReport,
  type FeedbackRecord,
} from "./store";

// Small server-side LRU-style audio cache (key -> base64 WAV) so repeated phrases play instantly
const ttsCache = new Map<string, { audioBase64: string; mimeType: string; voice: string }>();
const TTS_CACHE_MAX = 80;

// Discovered Indian voices cache per language
let cachedIndianVoices: Array<{
  name: string;
  languageCode: string;
  accent?: string;
  gender?: string;
  persona?: string;
}> | null = null;

const DEFAULT_PREBUILT_VOICE: Record<Lang, string> = {
  mr: "mr-in-assistant-1", // 37yo Parent from Maharashtra, India (native Marathi female!)
  hi: "hi-in-assistant-1", // Warm conversational Indian Hindi/Urdu assistant
  en: "en-in-assistant-1", // 40yo Sibling from India (warm, empathic Indian English/Hinglish)
};

const CURATED_INDIAN_VOICES: Array<{
  name: string;
  label: string;
  languageCode: string;
  accent?: string;
  gender?: string;
  persona?: string;
}> = [
  { name: "mr-in-assistant-1", label: "Aai / Tai (Marathi · Maharashtra)", languageCode: "mr-IN", accent: "Marathi", gender: "female", persona: "Parent from Maharashtra, warm & clear" },
  { name: "mr-in-assistant-2", label: "Baba / Dada (Marathi · Maharashtra)", languageCode: "mr-IN", accent: "Marathi", gender: "male", persona: "Parent from Maharashtra, encouraging" },
  { name: "hi-in-assistant-1", label: "Hindi Companion (Male · Warm)", languageCode: "hi-IN", accent: "Hindi/Hindustani", gender: "male", persona: "Warm conversational friend" },
  { name: "hi-in-advisor-5", label: "Hindi Guide (Female · Calm)", languageCode: "hi-IN", accent: "Awadhi Hindi", gender: "female", persona: "Calm, trustworthy" },
  { name: "en-in-assistant-1", label: "Indian English / Hinglish (Male · Empathic)", languageCode: "en-IN", accent: "Indian English", gender: "male", persona: "Engaging & empathic sibling" },
  { name: "en-in-assistant-10", label: "Indian English / Hinglish (Male · Calm)", languageCode: "en-IN", accent: "Indian English", gender: "male", persona: "Calm & reassuring friend" },
  { name: "en-in-advisor-11", label: "Indian English / Hinglish (Female · Helpful)", languageCode: "en-IN", accent: "Indian English", gender: "female", persona: "Direct, calm & helpful" },
  { name: "Sulafat", label: "Sulafat (Studio Warm · Multilingual)", languageCode: "multi", accent: "Multilingual", gender: "neutral", persona: "Warm studio voice" },
];

const VOICE_STYLE: Record<Lang, string> = {
  mr: "warm, caring, unhurried natural Indian Marathi voice, speaking clearly and gently like a helpful neighbour guiding an elderly person, natural pauses, never robotic",
  hi: "warm, caring, unhurried natural Indian Hindi voice, speaking clearly and gently like a helpful family member guiding an elderly person, natural pauses, never robotic",
  en: "warm, reassuring, unhurried natural Indian English voice, speaking clearly and gently like a helpful guide, natural pauses, never robotic",
};

export function getApiStatus() {
  const configured = Boolean(process.env.GEMINI_API_KEY?.trim());
  return {
    geminiConfigured: configured,
    models: {
      understand: "gemini-3.8-flash",
      vision: "gemini-3.8-flash",
      tts: "gemini-3.8-flash-lite-tts",
      live: "gemini-live-1",
    },
    cachedAudioCount: ttsCache.size,
    groupStorage: getGroupStorageBackend(),
  };
}

export async function handleListVoices(lang?: Lang) {
  const ai = getAiClient();
  const base = CURATED_INDIAN_VOICES;
  if (!ai) {
    return { mode: "fallback" as const, voices: base };
  }

  try {
    if (!cachedIndianVoices) {
      const voicesApi = (ai as unknown as {
        voices?: {
          list?: (params?: Record<string, unknown>) => Promise<{
            voices?: Array<Record<string, unknown>>;
          }>;
        };
      }).voices;
      const merged: Array<{
        name: string;
        label?: string;
        languageCode: string;
        accent?: string;
        gender?: string;
        persona?: string;
      }> = [...base];

      if (voicesApi?.list) {
        const resMr = await voicesApi.list({ language_code: ["mr-IN"] });
        for (const v of resMr?.voices ?? []) {
          const id = String(v.id ?? "");
          if (id && !merged.some((m) => m.name === id)) {
            merged.push({
              name: id,
              label: `${String(v.display_name ?? id)} (${String(v.accent ?? "Marathi")})`,
              languageCode: String(v.language_code ?? "mr-IN"),
              accent: String(v.accent ?? ""),
              gender: String(v.gender ?? ""),
              persona: String(v.persona ?? ""),
            });
          }
        }
      }
      cachedIndianVoices = merged;
    }

    if (lang) {
      const target = lang === "mr" ? "mr" : lang === "hi" ? "hi" : "en";
      const sorted = [...cachedIndianVoices].sort((a, b) => {
        const am = a.languageCode.toLowerCase().startsWith(target) ? 0 : 1;
        const bm = b.languageCode.toLowerCase().startsWith(target) ? 0 : 1;
        return am - bm;
      });
      return { mode: "gemini" as const, voices: sorted };
    }
    return { mode: "gemini" as const, voices: cachedIndianVoices };
  } catch (err) {
    console.warn("[saathi] listVoices fallback:", err);
    return { mode: "fallback" as const, voices: base };
  }
}

export async function handleTts(body: {
  text?: string;
  lang?: Lang;
  voice?: string;
}) {
  const text = (body.text ?? "").trim();
  const lang: Lang = body.lang ?? "mr";
  if (!text) {
    return { mode: "fallback" as const, error: "Empty text" };
  }
  const chosenVoice = (body.voice ?? "").trim() || DEFAULT_PREBUILT_VOICE[lang];
  const cacheKey = `${lang}|${chosenVoice}|${text.slice(0, 400)}`;
  const cached = ttsCache.get(cacheKey);
  if (cached) {
    return {
      mode: "gemini" as const,
      cached: true,
      voice: cached.voice,
      mimeType: cached.mimeType,
      audioBase64: cached.audioBase64,
    };
  }

  const ai = getAiClient();
  if (!ai) {
    return { mode: "fallback" as const, reason: "no_key" };
  }

  try {
    const interaction = await (
      ai.interactions as unknown as {
        create: (arg: Record<string, unknown>) => Promise<{
          output_audio?: { data?: string; mime_type?: string };
        }>;
      }
    ).create({
      model: "gemini-3.8-flash-lite-tts",
      input: [
        {
          type: "user_input",
          content: [
            {
              type: "text",
              text: text.slice(0, 500),
              annotations: [
                {
                  type: "speech_metadata",
                  style: VOICE_STYLE[lang],
                },
              ],
            },
          ],
        },
      ],
      response_format: { type: "audio" },
      generation_config: {
        speech_config: [{ voice: chosenVoice }],
      },
      api_version: "v1beta",
    });

    const data = interaction.output_audio?.data;
    if (!data) {
      return { mode: "fallback" as const, reason: "empty_audio" };
    }
    const mimeType = interaction.output_audio?.mime_type || "audio/wav";
    if (ttsCache.size >= TTS_CACHE_MAX) {
      const oldest = ttsCache.keys().next().value;
      if (oldest) ttsCache.delete(oldest);
    }
    ttsCache.set(cacheKey, { audioBase64: data, mimeType, voice: chosenVoice });
    return {
      mode: "gemini" as const,
      cached: false,
      voice: chosenVoice,
      mimeType,
      audioBase64: data,
    };
  } catch (err) {
    console.warn("[saathi] Gemini TTS fallback:", err);
    return { mode: "fallback" as const, reason: "tts_error" };
  }
}

function getAiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  return new GoogleGenAI({ apiKey: key, apiVersion: "v1beta" });
}

function getLangName(lang: Lang): string {
  if (lang === "mr") return "Marathi (Devanagari)";
  if (lang === "hi") return "Hindi (Devanagari)";
  return "English";
}

function fallbackUnderstand(text: string | undefined, originStopId: string, profile: RiderProfile) {
  const matched = text ? matchDestinationByQuery(text) : null;
  const toolTrace: ToolTraceEntry[] = [];
  if (!matched) {
    return {
      mode: "fallback" as const,
      destinationId: null,
      profile,
      transcript: text ?? null,
      explanation: null,
      toolTrace,
    };
  }
  const options = findAndRankRoutes({
    originStopId,
    destinationStopId: matched.nearestStopId,
    profile,
    barriers: listReports(),
  });
  toolTrace.push({
    tool: "find_routes",
    args: { originStopId, destinationStopId: matched.nearestStopId, profile },
    resultSummary: `Returned ${options.length} ranked options offline/locally.`,
    timestamp: new Date().toISOString(),
  });
  return {
    mode: "fallback" as const,
    destinationId: matched.id,
    profile,
    transcript: text ?? null,
    explanation: null,
    toolTrace,
    options,
  };
}

// Reverse-geocode cache (rounded ~110m grid key) so repeated checks are instant
const geocodeCache = new Map<string, string>();
const placeSearchCache = new Map<string, { name: string; lat: number; lng: number; address: string } | null>();

export async function handleSearchPlace(body: {
  query?: string;
  userLat?: number;
  userLng?: number;
}) {
  const q = String(body.query ?? "").trim();
  if (q.length < 2) return { ok: false, place: null };

  const key = q.toLowerCase().replace(/\s+/g, " ");
  if (placeSearchCache.has(key)) {
    const hit = placeSearchCache.get(key) ?? null;
    return { ok: Boolean(hit), place: hit };
  }

  // Bias search near user (default Chhatrapati Sambhajinagar bounding box)
  const lat = Number.isFinite(Number(body.userLat)) ? Number(body.userLat) : 19.8762;
  const lng = Number.isFinite(Number(body.userLng)) ? Number(body.userLng) : 75.3433;
  const viewbox = `${lng - 0.18},${lat + 0.18},${lng + 0.18},${lat - 0.18}`;

  const trySearch = async (queryText: string, bounded: boolean) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const url =
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=in&q=${encodeURIComponent(queryText)}` +
        (bounded ? `&viewbox=${viewbox}&bounded=1` : `&viewbox=${viewbox}`);
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          "User-Agent": "SaathiMobilityPWA/1.0 (https://github.com/farukhshaha/saathi)",
          Accept: "application/json",
        },
      });
      if (!res.ok) return null;
      const arr = (await res.json()) as Array<{
        name?: string;
        display_name?: string;
        lat: string;
        lon: string;
      }>;
      const first = arr[0];
      if (!first) return null;
      const shortName = first.name || first.display_name?.split(",")[0]?.trim() || q;
      const shortAddr = first.display_name?.split(",").slice(0, 3).join(", ").trim() || shortName;
      return {
        name: shortName,
        lat: Number(first.lat),
        lng: Number(first.lon),
        address: shortAddr,
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  // Try local city box first (with & without old/new OSM city tags) so local places never jump to another city!
  const localFacilityKeywords = [
    "police station", "fire station", "petrol pump", "petrol station",
    "gas station", "medical store", "medical", "pharmacy", "hospital",
    "clinic", "atm", "bank", "post office", "bus stop", "bus stand",
  ];
  const qLower = q.toLowerCase();
  const matchedFacility = localFacilityKeywords.find((kw) => qLower.includes(kw));

  let local =
    (await trySearch(q, true)) ??
    (await trySearch(`${q}, Chhatrapati Sambhajinagar`, true)) ??
    (await trySearch(`${q}, Aurangabad, Maharashtra`, true));

  // If a compound local query (e.g. "Kranti Chowk police station") has no exact OSM name,
  // find the nearest matching facility inside the city instead of jumping 1,000 km away to another city!
  if (!local && matchedFacility) {
    local = await trySearch(matchedFacility, true);
  }
  if (!local && !matchedFacility) {
    local = await trySearch(q, false);
  }

  placeSearchCache.set(key, local);
  return { ok: Boolean(local), place: local };
}

// Verified campus/landmark proximity lookup so exact names like "MIT Aurangabad" resolve reliably
const KNOWN_PLACES: Array<{ name: string; lat: number; lng: number; radiusM: number }> = [
  { name: "MIT Aurangabad (Beed Bypass Campus)", lat: 19.8490, lng: 75.3248, radiusM: 550 },
  { name: "Ghati Hospital (GMCH)", lat: 19.8905, lng: 75.3190, radiusM: 450 },
  { name: "Central Bus Stand (CBS)", lat: 19.8809, lng: 75.3168, radiusM: 350 },
  { name: "Chhatrapati Sambhajinagar Railway Station (AWB)", lat: 19.8596, lng: 75.3113, radiusM: 400 },
  { name: "Kranti Chowk", lat: 19.8732, lng: 75.3287, radiusM: 300 },
  { name: "CIDCO Bus Stand (N-1)", lat: 19.8754, lng: 75.3671, radiusM: 350 },
  { name: "Prozone Mall", lat: 19.8767, lng: 75.3722, radiusM: 400 },
  { name: "MGM Hospital / University", lat: 19.8778, lng: 75.3519, radiusM: 450 },
  { name: "Bibi Ka Maqbara", lat: 19.9013, lng: 75.3202, radiusM: 450 },
  { name: "Baba Petrol Pump", lat: 19.8741, lng: 75.3158, radiusM: 250 },
];

export async function handleLocate(body: {
  lat?: number;
  lng?: number;
  lang?: Lang;
}) {
  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, error: "Valid lat and lng required" };
  }

  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  let placeLabel = geocodeCache.get(key) ?? "";

  // Check exact known campus/landmark proximity first (fast & never vague!)
  if (!placeLabel) {
    const toRad = (d: number) => (d * Math.PI) / 180;
    for (const kp of KNOWN_PLACES) {
      const dLat = toRad(kp.lat - lat);
      const dLng = toRad(kp.lng - lng);
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat)) * Math.cos(toRad(kp.lat)) * Math.sin(dLng / 2) ** 2;
      const distM = 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      if (distM <= kp.radiusM) {
        placeLabel = kp.name;
        geocodeCache.set(key, placeLabel);
        break;
      }
    }
  }

  if (!placeLabel) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&namedetails=1&addressdetails=1`;
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          "User-Agent": "SaathiMobilityPWA/1.0 (https://github.com/farukhshaha/saathi)",
          Accept: "application/json",
        },
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as {
          name?: string;
          namedetails?: Record<string, string>;
          display_name?: string;
          address?: Record<string, string>;
        };
        const a = data.address ?? {};
        const primary =
          data.namedetails?.name ||
          data.name ||
          a.university ||
          a.college ||
          a.hospital ||
          a.amenity ||
          a.building ||
          a.office ||
          a.road ||
          a.quarter ||
          a.neighbourhood ||
          a.suburb ||
          a.locality;
        const area =
          a.suburb || a.neighbourhood || a.quarter || a.city_district || a.town || a.city || "Chhatrapati Sambhajinagar";
        placeLabel = primary
          ? area && !primary.includes(area)
            ? `${primary}, ${area}`
            : primary
          : (data.display_name?.split(",").slice(0, 2).join(", ").trim() ?? "");
        if (placeLabel) geocodeCache.set(key, placeLabel);
      }
    } catch {
      // fall through cleanly to nearest stop name
    }
  }

  const nearestStop = findNearestOfKind(lat, lng);
  const nearestBusHub = findNearestOfKind(lat, lng, ["stop-cbs", "stop-cidco"]);
  const nearestRail = findNearestOfKind(lat, lng, ["stop-railway"]);

  if (!placeLabel) {
    placeLabel = nearestStop
      ? `Near ${nearestStop.stop.name.en} (${nearestStop.distanceM} m away)`
      : "Your current GPS location";
  }

  const walkMin = nearestStop ? Math.max(1, Math.round(nearestStop.distanceM / 75)) : null;

  return {
    ok: true,
    lat,
    lng,
    placeLabel,
    nearestStop: nearestStop
      ? {
          id: nearestStop.stop.id,
          name: nearestStop.stop.name,
          distanceM: nearestStop.distanceM,
          direction: nearestStop.direction,
          walkMin,
        }
      : null,
    nearestBusHub: nearestBusHub
      ? {
          id: nearestBusHub.stop.id,
          name: nearestBusHub.stop.name,
          distanceM: nearestBusHub.distanceM,
          direction: nearestBusHub.direction,
        }
      : null,
    nearestRail: nearestRail
      ? {
          id: nearestRail.stop.id,
          name: nearestRail.stop.name,
          distanceM: nearestRail.distanceM,
          direction: nearestRail.direction,
        }
      : null,
    exitGuidance: nearestStop
      ? `You are at ${placeLabel}. Step 1: Walk outside your building/campus gate to the main road. Step 2: Head ${nearestStop.direction} ~${nearestStop.distanceM} m (${walkMin} min) to ${nearestStop.stop.name.en} — tap Open Live Map to see every turn.`
      : `You are at ${placeLabel}. Walk outside to the main road and open Live Map for directions.`,
  };
}

function findMatchingVerifiedTrain(query: string): {
  number: string;
  name: string;
  departure: string;
  to: string;
  inMinutesText: string;
} | null {
  const q = query.toLowerCase();
  const trains = directoryRaw.trains ?? [];
  const matches = trains.filter(
    (tr) =>
      tr.to.toLowerCase().includes(q) ||
      (q.includes("mumbai") && tr.to.toLowerCase().includes("mumbai")) ||
      (q.includes("hyderabad") && tr.to.toLowerCase().includes("hyderabad")) ||
      (q.includes("nanded") && tr.to.toLowerCase().includes("nanded")) ||
      (q.includes("hingoli") && tr.to.toLowerCase().includes("hingoli"))
  );
  if (matches.length === 0) return null;

  // Pick the next upcoming train using IST clock
  const nowIst = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const nowMin = nowIst.getUTCHours() * 60 + nowIst.getUTCMinutes();
  const parseMin = (hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? (h ?? 0) * 60 + (m ?? 0) : null;
  };
  let best: { tr: (typeof matches)[number]; waitMin: number } | null = null;
  for (const tr of matches) {
    const depMin = parseMin(tr.departure);
    if (depMin === null) continue;
    const waitMin = depMin >= nowMin ? depMin - nowMin : depMin + 1440 - nowMin;
    if (!best || waitMin < best.waitMin) best = { tr, waitMin };
  }
  if (!best) return null;
  const label = best.waitMin >= 60 ? `in ${formatDuration(best.waitMin)}` : `in ${best.waitMin} min`;
  return {
    number: best.tr.number,
    name: best.tr.name,
    departure: best.tr.departure,
    to: best.tr.to,
    inMinutesText: label,
  };
}

function buildPlaceOsmResult(args: {
  mode: "fallback" | "gemini";
  query: string;
  place: { name: string; lat: number; lng: number; address: string };
  originStopId: string;
  detectedPlace?: string;
  userLat?: number;
  userLng?: number;
  profile: RiderProfile;
  lang: Lang;
  priorTrace?: ToolTraceEntry[];
  explanation?: string | null;
}) {
  const { place, originStopId, profile, lang } = args;
  const nearest = findNearestOfKind(place.lat, place.lng);
  const orig = STOPS.find((s) => s.id === originStopId);
  const uLat = args.userLat ?? orig?.lat ?? 19.8762;
  const uLng = args.userLng ?? orig?.lng ?? 75.3433;
  // Use accurate haversine distance (scaled 1.2x for road distance)
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(place.lat - uLat);
  const dLng = toRad(place.lng - uLng);
  const hav =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(uLat)) * Math.cos(toRad(place.lat)) * Math.sin(dLng / 2) ** 2;
  const airKm = 6371 * 2 * Math.atan2(Math.sqrt(hav), Math.sqrt(1 - hav));
  const dKm = Math.max(0.4, Number((airKm * 1.22).toFixed(1)));
  const placeName = place.name;

  // FAR INTERCITY (> 50 km): NEVER suggest a 2,000 km auto or walk!
  // Route local leg (auto <= 50 km) to Railway Station (AWB), CBS Bus Stand, or Airport (IXU).
  if (dKm > 50) {
    const railStop = STOPS.find((s) => s.id === "stop-railway") ?? orig;
    const cbsStop = STOPS.find((s) => s.id === "stop-cbs") ?? orig;
    const distToRailKm =
      railStop?.lat != null && railStop?.lng != null
        ? Math.max(
            0.5,
            Number(
              (
                6371 *
                2 *
                Math.atan2(
                  Math.sqrt(
                    Math.sin(toRad(railStop.lat - uLat) / 2) ** 2 +
                      Math.cos(toRad(uLat)) *
                        Math.cos(toRad(railStop.lat)) *
                        Math.sin(toRad(railStop.lng - uLng) / 2) ** 2
                  ),
                  Math.sqrt(
                    1 -
                      (Math.sin(toRad(railStop.lat - uLat) / 2) ** 2 +
                        Math.cos(toRad(uLat)) *
                          Math.cos(toRad(railStop.lat)) *
                          Math.sin(toRad(railStop.lng - uLng) / 2) ** 2)
                  )
                ) *
                1.25
              ).toFixed(1)
            )
          )
        : 3;
    const localAutoFare = Math.max(10, Math.round(distToRailKm * 10));
    const localAutoMin = Math.max(6, Math.round(distToRailKm * 3.5));
    const nextTrain = findMatchingVerifiedTrain(placeName + " " + args.query);
    const distText = formatDistance(dKm * 1000);
    const trainNextText = nextTrain
      ? `Next: ${nextTrain.number} ${nextTrain.name} at ${nextTrain.departure} (${nextTrain.inMinutesText}) — verify live on NTES / 139`
      : `Check live trains to ${placeName} on NTES / IRCTC or call 139`;

    const longOptions: Array<Record<string, unknown>> = [
      {
        id: `intercity-train-${Date.now()}`,
        label: "easiest" as const,
        modeSummary: `Auto to AWB Station → Train to ${placeName} (~${distText})`,
        routeId: null,
        routeNumber: nextTrain ? nextTrain.number : "TRAIN",
        originStopId,
        destinationStopId: railStop?.id ?? "stop-railway",
        durationMin: null,
        fareInr: null, // Honest: train ticket fare is Not known (local auto leg shown separately)
        walkMeters: 80,
        transfers: 1,
        waitMin: 10,
        nextBusText: trainNextText,
        boardingPoint: `${args.detectedPlace || "Your location"} → Auto (~₹${localAutoFare}) → Railway Station (AWB)`,
        helplineNumber: "139",
        helplineTel: "139",
        lastBus: null,
        lastBusWarning: false,
        comfortScore: 86,
        penalty: 22,
        why: {
          mr: `${placeName} खूप दूर आहे (~${distText}). आधी ऑटोने रेल्वे स्थानक (अंदाजे ₹${localAutoFare}, ${localAutoMin} मि.) गाठा, नंतर ट्रेन पकडा.`,
          hi: `${placeName} काफ़ी दूर है (~${distText})। पहले ऑटो से रेलवे स्टेशन (अनुमानित ₹${localAutoFare}, ${localAutoMin} मि.) जाएँ, फिर ट्रेन लें।`,
          en: `${placeName} is ~${distText} away — too far for auto. Take local auto to Railway Station (AWB) (~${formatDistance(distToRailKm * 1000)}, est. ₹${localAutoFare}), then take a train.`,
        },
        provenance: "estimated" as const,
        source: nextTrain
          ? "Verified AWB train list + local ₹10/km auto leg"
          : "Long-distance rail hub guidance (ticket fare & timing: check 139 / NTES)",
        updatedAt: "2026-12-30",
        barriers: [],
        steps: [
          {
            id: "lt-1",
            kind: "walk" as const,
            stopId: originStopId,
            walkMeters: 80,
            showTrafficWarning: true,
            instruction: {
              mr: `बाहेर मुख्य रस्त्यावर या.`,
              hi: `बाहर मुख्य सड़क पर आएँ।`,
              en: `Step outside to the main road.`,
            },
          },
          {
            id: "lt-2",
            kind: "ride" as const,
            stopId: railStop?.id ?? "stop-railway",
            instruction: {
              mr: `स्थानिक ऑटोने रेल्वे स्थानक (AWB) ला जा (~${formatDistance(distToRailKm * 1000)}, अंदाजे ₹${localAutoFare}, ${localAutoMin} मि.).`,
              hi: `लोकल ऑटो से रेलवे स्टेशन (AWB) जाएँ (~${formatDistance(distToRailKm * 1000)}, लगभग ₹${localAutoFare}, ${localAutoMin} मि.)।`,
              en: `Local leg: Take an auto to Chhatrapati Sambhajinagar Railway Station (AWB) (~${formatDistance(distToRailKm * 1000)}, est. ₹${localAutoFare}, ${localAutoMin} min).`,
            },
          },
          {
            id: "lt-3",
            kind: "board" as const,
            stopId: railStop?.id ?? "stop-railway",
            showDriverCard: true,
            instruction: {
              mr: `${placeName} साठी ट्रेन पकडा. ${nextTrain ? `पुढील ट्रेन: ${nextTrain.number} ${nextTrain.name} (${nextTrain.departure}).` : `वेळ व तिकीट 139 / IRCTC वर तपासा.`}`,
              hi: `${placeName} के लिए ट्रेन लें। ${nextTrain ? `अगली ट्रेन: ${nextTrain.number} ${nextTrain.name} (${nextTrain.departure}).` : `समय व टिकट 139 / IRCTC पर देखें।`}`,
              en: nextTrain
                ? `Board ${nextTrain.number} ${nextTrain.name} (scheduled ${nextTrain.departure}, ${nextTrain.inMinutesText}). Confirm live platform on NTES / 139.`
                : `Check live trains & seat availability to ${placeName} on IRCTC / NTES or call 139.`,
            },
          },
        ],
      },
    ];

    // Medium intercity (50–900 km): also offer MSRTC / Intercity Bus from CBS
    if (dKm <= 900) {
      longOptions.push({
        id: `intercity-bus-${Date.now()}`,
        label: "cheapest" as const,
        modeSummary: `Auto to CBS → Intercity Bus to ${placeName} (~${distText})`,
        routeId: null,
        routeNumber: "MSRTC",
        originStopId,
        destinationStopId: cbsStop?.id ?? "stop-cbs",
        durationMin: null,
        fareInr: null,
        walkMeters: 80,
        transfers: 1,
        waitMin: 15,
        nextBusText: `Check MSRTC / intercity bus departures to ${placeName} at 0240-2240184`,
        boardingPoint: `${args.detectedPlace || "Your location"} → Auto → Central Bus Stand (CBS)`,
        helplineNumber: "0240-2240184",
        helplineTel: "02402240184",
        lastBus: null,
        lastBusWarning: false,
        comfortScore: 74,
        penalty: 40,
        why: {
          mr: `CBS बस स्थानकावरून ${placeName} साठी बस चौकशी करा (0240-2240184).`,
          hi: `CBS बस स्टैंड से ${placeName} की बस जाँचें (0240-2240184)।`,
          en: `Take a local auto to Central Bus Stand (CBS), then ask for MSRTC / intercity buses to ${placeName} (0240-2240184).`,
        },
        provenance: "estimated" as const,
        source: "CBS intercity bus enquiry guidance (fare & timing not known)",
        updatedAt: "2026-12-30",
        barriers: [],
        steps: [
          {
            id: "lb-1",
            kind: "ride" as const,
            stopId: cbsStop?.id ?? "stop-cbs",
            instruction: {
              mr: `स्थानिक ऑटोने CBS बस स्थानक गाठा.`,
              hi: `लोकल ऑटो से CBS बस स्टैंड जाएँ।`,
              en: `Local leg: Take an auto to Central Bus Stand (CBS).`,
            },
          },
          {
            id: "lb-2",
            kind: "board" as const,
            stopId: cbsStop?.id ?? "stop-cbs",
            instruction: {
              mr: `चौकशी काउंटर (0240-2240184) वर ${placeName} बसची वेळ व भाडे विचारा.`,
              hi: `पूछताछ काउंटर (0240-2240184) पर ${placeName} बस का समय व किराया पूछें।`,
              en: `Ask CBS enquiry (0240-2240184) for the next bus & fare to ${placeName}.`,
            },
          },
        ],
      });
    } else {
      // Very far (> 900 km, e.g., Assam, Kerala, Kolkata, Delhi): also offer Flight from IXU Airport!
      longOptions.push({
        id: `intercity-flight-${Date.now()}`,
        label: "fastest" as const,
        modeSummary: `Auto to Airport (IXU) → Flight to ${placeName} (~${distText})`,
        routeId: null,
        routeNumber: "FLIGHT",
        originStopId,
        destinationStopId: "stop-cidco",
        durationMin: null,
        fareInr: null,
        walkMeters: 50,
        transfers: 1,
        waitMin: 60,
        nextBusText: `Check live flights from Chhatrapati Sambhajinagar (IXU) to ${placeName}`,
        boardingPoint: `Chhatrapati Sambhajinagar Airport (IXU · Chikalthana)`,
        helplineNumber: "139",
        helplineTel: "139",
        lastBus: null,
        lastBusWarning: false,
        comfortScore: 92,
        penalty: 18,
        why: {
          mr: `${placeName} खूप दूर (~${distText}) असल्यामुळे विमान हा सर्वात जलद पर्याय आहे (IXU विमानतळ).`,
          hi: `${placeName} बहुत दूर (~${distText}) है, इसलिए फ़्लाइट सबसे तेज़ विकल्प है (IXU एयरपोर्ट)।`,
          en: `Fastest for ~${distText}: take a local auto to Airport (IXU, Chikalthana) and check live flights to ${placeName}. Ticket fare is Not known.`,
        },
        provenance: "estimated" as const,
        source: "Airport hub guidance (live flight schedules & fares not known)",
        updatedAt: "2026-12-30",
        barriers: [],
        steps: [
          {
            id: "lf-1",
            kind: "ride" as const,
            stopId: "stop-cidco",
            instruction: {
              mr: `चिकलठाणा विमानतळ (IXU) कडे ऑटो किंवा टॅक्सीने जा.`,
              hi: `चिकलठाणा एयरपोर्ट (IXU) के लिए ऑटो या कैब लें।`,
              en: `Take an auto or cab to Chhatrapati Sambhajinagar Airport (IXU, Chikalthana).`,
            },
          },
          {
            id: "lf-2",
            kind: "board" as const,
            stopId: "stop-cidco",
            instruction: {
              mr: `${placeName} साठी थेट/कनेक्टिंग फ्लाइट वेळापत्रक व भाडे एअरलाईन अ‍ॅपवर तपासा.`,
              hi: `${placeName} के लिए फ़्लाइट का समय व किराया एयरलाइन ऐप पर जाँचें।`,
              en: `Check live flights & fares to ${placeName} on your airline app.`,
            },
          },
        ],
      });
    }

    return {
      mode: args.mode,
      destinationId: "place-osm",
      destinationName: { mr: placeName, hi: placeName, en: placeName },
      profile,
      transcript: args.query,
      explanation:
        args.explanation ??
        (longOptions[0]!.why as { mr: string; hi: string; en: string })[lang],
      toolTrace: [
        ...(args.priorTrace ?? []),
        {
          tool: "search_place_intercity",
          args: { query: args.query, approxKm: dKm },
          resultSummary: `Long-distance (${distText} > 50 km): routed via Train/Bus/Flight hubs instead of auto.`,
          timestamp: new Date().toISOString(),
        },
      ],
      options: longOptions,
    };
  }

  // LOCAL (<= 50 km): Auto at ₹10/km (+ Walk option only when <= 10 km!)
  const autoFare = Math.max(10, Math.round(dKm * 10));
  const autoMin = Math.max(4, Math.round(dKm * 3.5));
  const walkMin = Math.max(5, Math.round(dKm * 13));
  const options = [
    {
      id: `place-auto-${Date.now()}`,
      label: "easiest" as const,
      modeSummary: `Auto to ${placeName}`,
      routeId: null,
      routeNumber: "AUTO",
      originStopId,
      destinationStopId: nearest?.stop.id ?? originStopId,
      durationMin: autoMin,
      fareInr: autoFare,
      walkMeters: 30,
      transfers: 0,
      waitMin: 3,
      nextBusText: "On demand",
      boardingPoint: args.detectedPlace || "Outside your gate",
      helplineNumber: "112",
      helplineTel: "112",
      lastBus: null,
      lastBusWarning: false,
      comfortScore: 90,
      penalty: 18,
      why: {
        mr: `थेट ${placeName} (~${formatDistance(dKm * 1000)}, ₹10/कि.मी.).`,
        hi: `सीधा ${placeName} (~${formatDistance(dKm * 1000)}, ₹10/कि.मी.).`,
        en: `Direct auto to ${placeName} (~${formatDistance(dKm * 1000)} at ₹10/km).`,
      },
      provenance: "estimated" as const,
      source: "OpenStreetMap place + ₹10/km estimate",
      updatedAt: "2026-12-30",
      barriers: [],
      steps: [
        {
          id: "p-exit",
          kind: "walk" as const,
          stopId: originStopId,
          walkMeters: 50,
          showTrafficWarning: true,
          instruction: {
            mr: `${placeName} साठी बाहेर मुख्य रस्त्यावर या.`,
            hi: `${placeName} के लिए बाहर मुख्य सड़क पर आएँ।`,
            en: `Step outside to the main road.`,
          },
        },
        {
          id: "p-go",
          kind: "ride" as const,
          stopId: nearest?.stop.id ?? originStopId,
          showDriverCard: true,
          instruction: {
            mr: `ऑटोने ${placeName} ला जा (अंदाजे ₹${autoFare}, ${formatDuration(autoMin)}).`,
            hi: `ऑटो से ${placeName} जाएँ (अनुमानित ₹${autoFare}, ${formatDuration(autoMin)}).`,
            en: `Take an auto to ${placeName} (est. ₹${autoFare}, ~${formatDuration(autoMin)}).`,
          },
        },
        {
          id: "p-arr",
          kind: "arrive" as const,
          stopId: nearest?.stop.id ?? originStopId,
          instruction: {
            mr: `${placeName} येथे पोहोचलात.`,
            hi: `${placeName} पहुँच गए।`,
            en: `Arrive at ${placeName}.`,
          },
        },
      ],
    },
    ...(dKm <= 10
      ? [
          {
            id: `place-walk-${Date.now()}`,
            label: "cheapest" as const,
            modeSummary: `Walk to ${placeName}`,
            routeId: null,
            routeNumber: "WALK",
            originStopId,
            destinationStopId: nearest?.stop.id ?? originStopId,
            durationMin: walkMin,
            fareInr: 0,
            walkMeters: Math.round(dKm * 1000),
            transfers: 0,
            waitMin: 0,
            nextBusText: "Leave anytime",
            boardingPoint: args.detectedPlace || "Current location",
            lastBus: null,
            lastBusWarning: false,
            comfortScore: dKm <= 1.2 ? 80 : 45,
            penalty: 40,
            why: {
              mr: `मोफत चालत जा (~${formatDistance(dKm * 1000)}, ${formatDuration(walkMin)}).`,
              hi: `मुफ़्त पैदल जाएँ (~${formatDistance(dKm * 1000)}, ${formatDuration(walkMin)}).`,
              en: `Free walk (~${formatDistance(dKm * 1000)}, ${formatDuration(walkMin)}).`,
            },
            provenance: "estimated" as const,
            source: "OpenStreetMap place search",
            updatedAt: "2026-12-30",
            barriers: [],
            steps: [
              {
                id: "pw-1",
                kind: "walk" as const,
                stopId: nearest?.stop.id ?? originStopId,
                walkMeters: Math.round(dKm * 1000),
                showTrafficWarning: true,
                instruction: {
                  mr: `नकाशा पाहून ${placeName} कडे चाला (${formatDuration(walkMin)}).`,
                  hi: `मैप देखकर ${placeName} की ओर चलें (${formatDuration(walkMin)}).`,
                  en: `Follow the map to ${placeName} (~${formatDuration(walkMin)} walk).`,
                },
              },
              {
                id: "pw-2",
                kind: "arrive" as const,
                stopId: nearest?.stop.id ?? originStopId,
                instruction: {
                  mr: `${placeName} येथे पोहोचलात.`,
                  hi: `${placeName} पहुँच गए।`,
                  en: `Arrive at ${placeName}.`,
                },
              },
            ],
          },
        ]
      : [
          {
            id: `place-bus-${Date.now()}`,
            label: "cheapest" as const,
            modeSummary: `City / Local Bus toward ${placeName} (~${formatDistance(dKm * 1000)})`,
            routeId: null,
            routeNumber: "BUS",
            originStopId,
            destinationStopId: nearest?.stop.id ?? originStopId,
            durationMin: null,
            fareInr: null,
            walkMeters: 250,
            transfers: 1,
            waitMin: 15,
            nextBusText: "Check local bus timings at CBS (0240-2240184) / ASCDCL (0240-2617101)",
            boardingPoint: nearest?.stop.name.en ?? "Central Bus Stand (CBS)",
            helplineNumber: "0240-2240184",
            helplineTel: "02402240184",
            lastBus: null,
            lastBusWarning: false,
            comfortScore: 68,
            penalty: 45,
            why: {
              mr: `${placeName} साठी स्थानिक बस स्वस्त पर्याय आहे (भाडे तिकीट काउंटरवर तपासा).`,
              hi: `${placeName} के लिए लोकल बस सस्ता विकल्प है (किराया काउंटर पर जाँचें)।`,
              en: `Cheaper local bus option for ~${formatDistance(dKm * 1000)} (exact bus fare Not known — ask conductor).`,
            },
            provenance: "estimated" as const,
            source: "Regional bus guidance (exact fare not known)",
            updatedAt: "2026-12-30",
            barriers: [],
            steps: [
              {
                id: "pb-1",
                kind: "walk" as const,
                stopId: nearest?.stop.id ?? originStopId,
                walkMeters: 250,
                showTrafficWarning: true,
                instruction: {
                  mr: `${nearest?.stop.name.mr ?? "बस थांब्या"} कडे जा.`,
                  hi: `${nearest?.stop.name.hi ?? "बस स्टॉप"} की ओर जाएँ।`,
                  en: `Head to ${nearest?.stop.name.en ?? "nearest bus stop"} for a bus toward ${placeName}.`,
                },
              },
            ],
          },
        ]),
  ];
  return {
    mode: args.mode,
    destinationId: "place-osm",
    destinationName: { mr: placeName, hi: placeName, en: placeName },
    profile,
    transcript: args.query,
    explanation: args.explanation ?? options[0]!.why[lang],
    toolTrace: [
      ...(args.priorTrace ?? []),
      {
        tool: "search_place",
        args: { query: args.query, approxKm: dKm },
        resultSummary: `Found via OpenStreetMap: ${place.address}`,
        timestamp: new Date().toISOString(),
      },
    ],
    options,
  };
}

export async function handleUnderstand(body: {
  text?: string;
  audioBase64?: string;
  audioMimeType?: string;
  originStopId?: string;
  detectedPlace?: string;
  userLat?: number;
  userLng?: number;
  profile?: RiderProfile;
  lang?: Lang;
}) {
  const originStopId = body.originStopId ?? "stop-cbs";
  const defaultProfile: RiderProfile = body.profile ?? "student";
  const lang: Lang = body.lang ?? "mr";

  // Immediately support major intercity destinations like Pune, Mumbai, Nagpur, Nashik, Hyderabad!
  if (body.text) {
    const city = matchIntercityTarget(body.text);
    if (city) {
      const place = body.detectedPlace || "your current location";
      const opts = buildIntercityJourneyOptions({
        city,
        placeLabel: place,
        originStopId,
        userLat: body.userLat ?? null,
        userLng: body.userLng ?? null,
      });
      return {
        mode: "gemini" as const,
        destinationId: city.id,
        destinationName: city.name,
        profile: defaultProfile,
        transcript: body.text,
        explanation: opts[0]?.why[lang] ?? null,
        toolTrace: [
          {
            tool: "plan_intercity_hub_steps",
            args: { city: city.name.en, from: place, userLat: body.userLat ?? null, userLng: body.userLng ?? null },
            resultSummary: `Built ${opts.length} door-to-hub micro-step routes via ${opts[0]?.boardingPoint ?? "hub"}.`,
            timestamp: new Date().toISOString(),
          },
        ],
        options: opts,
      };
    }
  }

  const ai = getAiClient();

  if (!ai) {
    const fb = fallbackUnderstand(body.text, originStopId, defaultProfile);
    if (!fb.destinationId && body.text) {
      const sp = await handleSearchPlace({ query: body.text, userLat: body.userLat, userLng: body.userLng });
      if (sp.ok && sp.place) {
        return buildPlaceOsmResult({
          mode: "fallback",
          query: body.text,
          place: sp.place,
          originStopId,
          detectedPlace: body.detectedPlace,
          userLat: body.userLat,
          userLng: body.userLng,
          profile: defaultProfile,
          lang,
        });
      }
    }
    return fb;
  }

  const destCatalog =
    DESTINATIONS.map((d) => `${d.id}: ${d.name.en} (${d.name.mr})`).join("\n") +
    "\nIntercity cities (supported with campus-to-hub step-by-step guidance):\ncity-pune: Pune (पुणे)\ncity-mumbai: Mumbai (मुंबई)\ncity-nagpur: Nagpur (नागपूर)\ncity-nashik: Nashik (नाशिक)\ncity-hyderabad: Hyderabad (हैदराबाद)\ncity-shirdi: Shirdi (शिर्डी)\ncity-nanded: Nanded (नांदेड)\ncity-jalna: Jalna (जालना)\ncity-delhi: Delhi (दिल्ली)\ncity-bengaluru: Bengaluru (बेंगळुरू)\ncity-kolkata: Kolkata (कोलकाता)";
  const stopCatalog = STOPS.map((s) => `${s.id}: ${s.name.en}`).join("\n");

  const toolTrace: ToolTraceEntry[] = [];
  const functionDeclarations: FunctionDeclaration[] = [
    {
      name: "find_routes",
      description:
        "Find deterministic public transit routes in Chhatrapati Sambhajinagar between two stops.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          destination_id: {
            type: Type.STRING,
            description: "Destination ID from the provided catalog (e.g. dest-ghati).",
          },
          profile: {
            type: Type.STRING,
            description: "senior | wheelchair | low_vision | student | newcomer",
          },
        },
        required: ["destination_id"],
      },
    },
    {
      name: "score_route",
      description: "Return comfort penalty breakdown and barrier notes for a chosen destination and profile.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          destination_id: { type: Type.STRING },
          profile: { type: Type.STRING },
        },
        required: ["destination_id", "profile"],
      },
    },
    {
      name: "search_place",
      description:
        "Search OpenStreetMap for any local place, shop, police station, fire station, private hospital, clinic, college, temple, colony, bank, or address in Chhatrapati Sambhajinagar that is NOT one of the exact known catalog destinations.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: {
            type: Type.STRING,
            description: "Exact place name to search on OpenStreetMap (e.g. 'police station', 'D-Mart', 'Apollo Hospital').",
          },
          profile: {
            type: Type.STRING,
            description: "senior | wheelchair | low_vision | student | newcomer",
          },
        },
        required: ["query"],
      },
    },
    {
      name: "report_barrier",
      description: "Record an accessibility barrier report at a stop.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          stop_id: { type: Type.STRING },
          kind: {
            type: Type.STRING,
            description: "broken_footpath | ramp_blocked | no_shelter | bus_late | crowded",
          },
          note: { type: Type.STRING },
        },
        required: ["stop_id", "kind", "note"],
      },
    },
  ];

  const contents: Array<Record<string, unknown>> = [];
  const parts: Array<Record<string, unknown>> = [
    {
      text: `You are Saathi, an inclusive urban mobility assistant for Chhatrapati Sambhajinagar.
Default origin stop: ${originStopId}. Default profile: ${defaultProfile}. Respond in ${getLangName(lang)}.
Known destinations:\n${destCatalog}\nKnown stops:\n${stopCatalog}\n
Rules:
1. Never invent bus numbers, fares, times, or stops.
2. ONLY call find_routes with a catalog destination_id when the rider CLEARLY means that EXACT landmark (e.g. 'Ghati Hospital', 'Railway Station', 'CBS', 'Prozone Mall', 'MGM', 'Bibi Ka Maqbara', 'Shahgunj', 'Paithan Gate', 'CIDCO', or an exact intercity city).
3. NEVER map a different local place to the closest-sounding catalog ID! Specifically: NEVER map 'police station', 'fire station', 'petrol station', or 'bus station' to dest-railway; NEVER map another hospital (e.g. 'Apollo', 'Bajaj', 'City Hospital', 'clinic') to dest-ghati; NEVER map another mall/shop to dest-prozone; NEVER map another college to dest-mgm.
4. For ANY other local place, shop, police station, hospital, colony, bank, or address, call search_place(query=...) with the exact place name the rider asked for!
5. Reply in at most 2 short plain sentences easy to read aloud to an older commuter.
${body.text ? `Rider message: ${body.text}` : "Listen to the rider audio clip."}`,
    },
  ];

  if (body.audioBase64 && body.audioMimeType) {
    // Strip codec suffixes like ";codecs=opus" which Gemini inlineData rejects on some formats
    const cleanMime = body.audioMimeType.split(";")[0]?.trim() || "audio/webm";
    parts.push({
      inlineData: {
        mimeType: cleanMime,
        data: body.audioBase64,
      },
    });
  }
  contents.push({ role: "user", parts });

  try {
    const withTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T> => {
      let timer: ReturnType<typeof setTimeout>;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("GEMINI_TIMEOUT")), ms);
      });
      return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
    };

    // Prefer fast gemini-3.1-flash-lite if gemini-3.8-flash spikes or stalls > 12s
    const modelsToTry = ["gemini-3.1-flash-lite", "gemini-3.8-flash"];
    let first = null;
    let usedModel = modelsToTry[0]!;
    let lastErr: unknown = null;
    for (const model of modelsToTry) {
      try {
        first = await withTimeout(
          ai.models.generateContent({
            model,
            contents,
            config: {
              ...(model === "gemini-3.8-flash" ? { thinkingConfig: { thinkingLevel: "low" as never } } : {}),
              tools: [{ functionDeclarations }],
            },
          }),
          12000
        );
        usedModel = model;
        break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (!first) throw lastErr ?? new Error("All Gemini models busy");

    let matchedDestId: string | null = null;
    let matchedDestName: { mr: string; hi: string; en: string } | undefined = undefined;
    let resolvedProfile: RiderProfile = defaultProfile;
    let options = undefined;
    let requestedPlaceQuery: string | null = null;

    const calls = first.functionCalls ?? [];
    for (const call of calls) {
      const args = (call.args ?? {}) as Record<string, unknown>;
      if (call.name === "search_place") {
        const q = String(args.query ?? body.text ?? "").trim();
        const prof = String(args.profile ?? defaultProfile) as RiderProfile;
        if (q) requestedPlaceQuery = q;
        if (["senior", "wheelchair", "low_vision", "student", "newcomer"].includes(prof)) {
          resolvedProfile = prof;
        }
      } else if (call.name === "find_routes" || call.name === "score_route") {
        const destId = String(args.destination_id ?? "");
        const intercity = matchIntercityTarget(destId.replace(/^city-/, ""));
        const dest = DEST_BY_ID[destId];
        const prof = String(args.profile ?? defaultProfile) as RiderProfile;
        if (intercity) {
          if (body.text && (body.text.toLowerCase().includes("delhi gate") || body.text.includes("दिल्ली गेट"))) {
            requestedPlaceQuery = body.text;
            continue;
          }
          matchedDestId = intercity.id;
          matchedDestName = intercity.name;
          resolvedProfile = ["senior", "wheelchair", "low_vision", "student", "newcomer"].includes(prof)
            ? prof
            : defaultProfile;
          options = buildIntercityJourneyOptions({
            city: intercity,
            placeLabel: body.detectedPlace || "your current location",
            originStopId,
            userLat: body.userLat ?? null,
            userLng: body.userLng ?? null,
          });
          toolTrace.push({
            tool: call.name,
            args,
            resultSummary: `Built ${options.length} campus-to-hub step-by-step routes for ${intercity.name.en}.`,
            timestamp: new Date().toISOString(),
          });
        } else if (dest) {
          // Server-side guard: reject wrong catalog guesses (e.g. "police station" -> dest-railway)
          if (!isValidCatalogMatch(body.text, dest.id)) {
            toolTrace.push({
              tool: call.name,
              args,
              resultSummary: `Rejected mismatched landmark ${dest.name.en} for "${body.text}"; searching OpenStreetMap instead.`,
              timestamp: new Date().toISOString(),
            });
            requestedPlaceQuery = body.text ?? null;
            continue;
          }
          matchedDestId = dest.id;
          matchedDestName = dest.name;
          resolvedProfile = ["senior", "wheelchair", "low_vision", "student", "newcomer"].includes(prof)
            ? prof
            : defaultProfile;
          options = findAndRankRoutes({
            originStopId,
            destinationStopId: dest.nearestStopId,
            profile: resolvedProfile,
            barriers: listReports(),
          });
          toolTrace.push({
            tool: call.name,
            args,
            resultSummary: `Found ${options.length} routes; easiest=${options[0]?.modeSummary ?? "none"} (comfort ${options[0] ? (options[0].comfortScore / 10).toFixed(1) : "?"}/10)`,
            timestamp: new Date().toISOString(),
          });
        }
      } else if (call.name === "report_barrier") {
        const report: BarrierReport = {
          id: crypto.randomUUID(),
          stopId: String(args.stop_id ?? originStopId),
          kind: (String(args.kind ?? "broken_footpath") as BarrierKind),
          note: String(args.note ?? "Reported via voice"),
          createdAt: new Date().toISOString(),
          isSample: false,
          syncStatus: "synced",
        };
        upsertReport(report);
        toolTrace.push({
          tool: "report_barrier",
          args,
          resultSummary: `Saved barrier report ${report.id}`,
          timestamp: new Date().toISOString(),
        });
      }
    }

    let explanation = first.text?.trim() || null;
    if (options && options.length > 0) {
      const easiest = options[0]!;
      try {
        const explainRes = await withTimeout(
          ai.models.generateContent({
            model: usedModel,
            contents: `Explain in at most 2 short friendly sentences in ${getLangName(lang)} why this option is best for a "${resolvedProfile}" commuter. Use ONLY these verified/estimated facts (say "Not known" for nulls):
Mode: ${easiest.modeSummary}, Time: ${easiest.durationMin ?? "Not known"} min, Fare: ${easiest.fareInr ?? "Not known"} INR, Walking: ${easiest.walkMeters} m, Transfers: ${easiest.transfers}, Active barrier notes: ${easiest.barriers.length}.`,
            ...(usedModel === "gemini-3.8-flash" ? { config: { thinkingConfig: { thinkingLevel: "low" as never } } } : {}),
          }),
          8000
        );
        explanation = explainRes.text?.trim() || explanation;
      } catch {
        explanation = explanation || easiest.why[lang];
      }
    }

    const searchQuery = requestedPlaceQuery || (!matchedDestId && body.text ? body.text : null);
    if (!matchedDestId && searchQuery) {
      const sp = await handleSearchPlace({ query: searchQuery, userLat: body.userLat, userLng: body.userLng });
      if (sp.ok && sp.place) {
        return buildPlaceOsmResult({
          mode: "gemini",
          query: searchQuery,
          place: sp.place,
          originStopId,
          detectedPlace: body.detectedPlace,
          userLat: body.userLat,
          userLng: body.userLng,
          profile: resolvedProfile,
          lang,
          priorTrace: toolTrace,
          explanation,
        });
      }
      const fb = fallbackUnderstand(searchQuery, originStopId, defaultProfile);
      return { ...fb, mode: "gemini" as const, explanation: explanation ?? fb.explanation, toolTrace: [...toolTrace, ...fb.toolTrace] };
    }

    return {
      mode: "gemini" as const,
      destinationId: matchedDestId,
      destinationName: matchedDestName,
      profile: resolvedProfile,
      transcript: body.text ?? "(audio input processed by Gemini)",
      explanation,
      toolTrace,
      options,
    };
  } catch (err) {
    console.warn("[saathi] Gemini understand fallback:", err);
    return fallbackUnderstand(body.text, originStopId, defaultProfile);
  }
}

export async function handleCheckBus(body: {
  imageBase64?: string;
  expectedRouteNumber?: string;
  destinationName?: string;
  lang?: Lang;
}) {
  const ai = getAiClient();
  const lang: Lang = body.lang ?? "mr";
  if (!ai || !body.imageBase64) {
    return {
      mode: "fallback" as const,
      isMatch: null,
      detectedText: "Offline / GEMINI_API_KEY not configured",
      spokenAnswer:
        lang === "mr"
          ? "कॅमेरा वाचन सध्या ऑफलाइन आहे. कृपया बस नंबर तपासा किंवा ड्रायव्हरला विचारा."
          : lang === "hi"
            ? "कैमरा पढ़ना अभी ऑफ़लाइन है। कृपया बस नंबर देखें या ड्राइवर से पूछें।"
            : "Bus-board reading requires internet & Gemini key. Please ask the conductor or check the board.",
    };
  }

  try {
    let res = null;
    let lastErr: unknown = null;
    for (const model of ["gemini-3.8-flash", "gemini-3.1-flash-lite"]) {
      try {
        res = await ai.models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: `Read the bus route number or destination board in this photo.
Expected route: "${body.expectedRouteNumber ?? ""}"
Expected destination: "${body.destinationName ?? ""}"
Return strict JSON with keys: {"isMatch": boolean|null, "detectedText": string, "spokenAnswer": string}.
Write spokenAnswer in ${getLangName(lang)} in 1 short clear sentence. If you cannot read the board clearly, set isMatch to null.`,
                },
                {
                  inlineData: {
                    mimeType: "image/jpeg",
                    data: body.imageBase64,
                  },
                },
              ],
            },
          ],
          config: {
            responseMimeType: "application/json",
            ...(model === "gemini-3.8-flash" ? { thinkingConfig: { thinkingLevel: "low" as never } } : {}),
          },
        });
        break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (!res) throw lastErr ?? new Error("All vision models busy");
    const parsed = JSON.parse(res.text ?? "{}") as {
      isMatch?: boolean | null;
      detectedText?: string;
      spokenAnswer?: string;
    };
    return {
      mode: "gemini" as const,
      isMatch: parsed.isMatch ?? null,
      detectedText: parsed.detectedText ?? "Unknown",
      spokenAnswer: parsed.spokenAnswer ?? "Could not confirm bus board clearly.",
    };
  } catch (err) {
    console.warn("[saathi] check-bus error:", err);
    return {
      mode: "fallback" as const,
      isMatch: null,
      detectedText: "Could not reach Gemini Vision",
      spokenAnswer: "Could not read the bus board right now. Please ask the conductor.",
    };
  }
}

export async function handleLiveToken(body: { lang?: Lang; profile?: RiderProfile }) {
  const ai = getAiClient();
  if (!ai) {
    throw new Error("GEMINI_API_KEY not configured on server");
  }
  const lang = body.lang ?? "mr";
  const profile = body.profile ?? "student";
  const interaction = await (ai.interactions as unknown as {
    create: (arg: Record<string, unknown>) => Promise<{ id: string }>;
    authTokens: { create: (id: string, opts: Record<string, unknown>) => Promise<{ auth_token: string }> };
  }).create({
    model: "gemini-live-1",
    store: false,
    system_instruction: `You are Saathi, a calm, reassuring transit voice companion in Chhatrapati Sambhajinagar helping a ${profile} commuter. Speak short clear sentences in ${getLangName(lang)}. Never invent bus routes or timings; tell the user to check the screen card or ask the conductor when unsure. Remind them to check traffic before crossing.`,
    generation_config: {
      thinking_level: "low",
      speech_config: [{ voice: "Fola", language: lang === "mr" ? "mr-IN" : lang === "hi" ? "hi-IN" : "en-US" }],
    },
    api_version: "v1beta",
  });

  const tokenRes = await (ai.interactions as unknown as {
    authTokens: { create: (id: string, opts: Record<string, unknown>) => Promise<{ auth_token: string }> };
  }).authTokens.create(interaction.id, { api_version: "v1beta" });

  return {
    interactionId: interaction.id,
    authToken: tokenRes.auth_token,
    model: "gemini-live-1",
  };
}

export function getReports() {
  return listReports();
}

export function addReport(report: BarrierReport) {
  return upsertReport(report);
}

export function addFeedback(entry: FeedbackRecord) {
  return recordFeedback(entry);
}

export function getAnalytics() {
  return getAnalyticsSummary();
}

export function createShareEntry(data: {
  routeSummary: string;
  destinationName: string;
  currentStep: string;
  arrived: boolean;
}) {
  const token = crypto.randomBytes(6).toString("hex");
  const rec = createShareRecord(token, data);
  return { token: rec.token, shareUrl: `/?share=${rec.token}`, expiresAt: rec.expiresAt };
}

export function patchShareEntry(
  token: string,
  patch: { currentStep?: string; arrived?: boolean; routeSummary?: string }
) {
  return updateShareRecord(token, patch);
}

export function getShareEntry(token: string) {
  return getShareRecord(token);
}

function serializeGroup(room: GroupRoom) {
  const list = Object.values(room.members);
  const monitors = list.filter((m) => m.role === "monitor");
  const travelers = list.filter((m) => m.role === "traveler");
  return {
    code: room.code,
    name: room.name,
    destinationName: room.destinationName,
    destinationLat: room.destinationLat,
    destinationLng: room.destinationLng,
    destinationUpdatedBy: room.destinationUpdatedBy,
    destinationUpdatedAt: room.destinationUpdatedAt,
    members: list,
    travelerCount: travelers.length,
    monitoringCount: monitors.length,
    monitorNames: monitors.map((m) => m.name),
    shareUrl: `/?group=${room.code}`,
    expiresAt: room.expiresAt,
  };
}

export async function handleCreateGroup(body: {
  name?: string;
  destinationName?: string;
  destinationLat?: number | null;
  destinationLng?: number | null;
  memberId?: string;
  memberName?: string;
  role?: GroupRole;
  lat?: number | null;
  lng?: number | null;
}) {
  const code = crypto.randomBytes(3).toString("hex").toUpperCase();
  const memberId = (body.memberId ?? crypto.randomUUID()).slice(0, 64);
  const role: GroupRole = body.role === "monitor" ? "monitor" : "traveler";
  const creator: GroupMember = {
    id: memberId,
    name: String(body.memberName ?? "Organizer").trim().slice(0, 40) || "Organizer",
    role,
    lat: typeof body.lat === "number" ? body.lat : null,
    lng: typeof body.lng === "number" ? body.lng : null,
    accuracy: null,
    status: role === "monitor" ? "Monitoring group" : "On the way",
    updatedAt: new Date().toISOString(),
  };
  const room = await createGroupRoomDb({
    code,
    name: String(body.name ?? "Saathi Group Trip").trim().slice(0, 60) || "Saathi Group Trip",
    destinationName: String(body.destinationName ?? "Shared Destination").trim().slice(0, 80),
    destinationLat: typeof body.destinationLat === "number" ? body.destinationLat : null,
    destinationLng: typeof body.destinationLng === "number" ? body.destinationLng : null,
    creator,
  });
  return { ...serializeGroup(room), memberId };
}

export async function handleJoinGroup(body: {
  code?: string;
  memberId?: string;
  memberName?: string;
  role?: GroupRole;
  lat?: number | null;
  lng?: number | null;
}) {
  const code = normalizeGroupCode(body.code ?? "");
  if (!code) return null;
  const memberId = (body.memberId ?? crypto.randomUUID()).slice(0, 64);
  const role: GroupRole = body.role === "monitor" ? "monitor" : "traveler";
  const room = await joinGroupRoomDb(code, {
    id: memberId,
    name: String(body.memberName ?? (role === "monitor" ? "Parent / Guardian" : "Traveler")).trim().slice(0, 40),
    role,
    lat: typeof body.lat === "number" ? body.lat : null,
    lng: typeof body.lng === "number" ? body.lng : null,
    accuracy: null,
    status: role === "monitor" ? "Monitoring group" : "Joined trip",
    updatedAt: new Date().toISOString(),
  });
  return room ? { ...serializeGroup(room), memberId } : null;
}

export async function handleUpdateGroupLocation(body: {
  code?: string;
  memberId?: string;
  memberName?: string;
  role?: GroupRole;
  lat?: number | null;
  lng?: number | null;
  accuracy?: number | null;
  status?: string;
}) {
  const code = normalizeGroupCode(body.code ?? "");
  const memberId = String(body.memberId ?? "").trim();
  if (!code || !memberId) return null;
  const room = await updateGroupMemberLocationDb(code, memberId, {
    lat: typeof body.lat === "number" ? body.lat : null,
    lng: typeof body.lng === "number" ? body.lng : null,
    accuracy: typeof body.accuracy === "number" ? body.accuracy : null,
    status: body.status ? String(body.status).slice(0, 80) : undefined,
    memberName: body.memberName ? String(body.memberName).trim().slice(0, 40) : undefined,
    role: body.role === "monitor" ? "monitor" : body.role === "traveler" ? "traveler" : undefined,
  });
  return room ? serializeGroup(room) : null;
}

export async function handleUpdateGroupDestination(body: {
  code?: string;
  destinationName?: string;
  destinationLat?: number | null;
  destinationLng?: number | null;
  updatedBy?: string;
}) {
  const code = normalizeGroupCode(body.code ?? "");
  const destinationName = String(body.destinationName ?? "").trim().slice(0, 100);
  if (!code || !destinationName) return null;
  const room = await updateGroupDestinationDb(code, {
    destinationName,
    destinationLat: typeof body.destinationLat === "number" ? body.destinationLat : null,
    destinationLng: typeof body.destinationLng === "number" ? body.destinationLng : null,
    updatedBy: String(body.updatedBy ?? "Group member").trim().slice(0, 40) || "Group member",
  });
  return room ? serializeGroup(room) : null;
}

export async function handleLeaveGroup(body: { code?: string; memberId?: string }) {
  const code = normalizeGroupCode(body.code ?? "");
  const memberId = String(body.memberId ?? "").trim();
  if (!code || !memberId) return null;
  const room = await leaveGroupRoomDb(code, memberId);
  return room ? serializeGroup(room) : null;
}

export async function handleGetGroup(code: string) {
  const room = await getGroupRoomDb(code);
  return room ? serializeGroup(room) : null;
}
