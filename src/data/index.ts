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

function normalizeQuery(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,!?;:'"()[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasPhrase(normalizedQuery: string, phrase: string): boolean {
  const p = normalizeQuery(phrase);
  if (!p) return false;
  // Use word boundaries for pure ASCII phrases so "rail" never matches "trail"
  if (/^[\x00-\x7F]+$/.test(p)) {
    return new RegExp(`(?:^|\\s)${escapeRegExp(p)}(?:\\s|$)`).test(normalizedQuery);
  }
  return normalizedQuery.includes(p);
}

// Generic nouns that should only match a hardcoded landmark when spoken alone
// (so "police station" never hijacks Railway Station, and "apollo hospital" never hijacks Ghati Hospital!)
const STANDALONE_ONLY_ALIASES: Record<string, string[]> = {
  "dest-ghati": ["hospital", "अस्पताल", "रुग्णालय", "दवाखाना"],
  "dest-home": ["home", "ghar", "घर"],
  "dest-family": ["family", "कुटुंब", "परिवार"],
  "dest-railway": ["station", "स्टेशन", "स्थानक"],
  "dest-cbs": ["bus stand", "bus stop", "बस स्थानक", "बस स्टैंड", "बस स्टॉप"],
  "dest-prozone": ["mall", "मॉल"],
  "dest-shahgunj": ["market", "बाजार", "बाज़ार"],
};

// Words indicating the rider wants a specific local business/facility (NOT the general area/junction/stop),
// e.g. "Kranti Chowk police station", "CIDCO HDFC bank", "Shahgunj medical store", "Paithan Gate hotel".
const SPECIFIC_FACILITY_TERMS: string[] = [
  "police", "thane", "thana", "fire", "petrol", "fuel", "gas", "cng", "ev",
  "charging", "atm", "bank", "hotel", "restaurant", "cafe", "bakery", "store",
  "shop", "mart", "dmart", "supermarket", "medical", "pharmacy", "chemist",
  "clinic", "lab", "diagnostic", "pathology", "office", "court", "school",
  "academy", "classes", "coaching", "tuition", "temple", "mandir", "masjid",
  "mosque", "dargah", "church", "gurudwara", "park", "garden", "gym", "salon",
  "cinema", "theatre", "theater", "showroom", "garage", "hostel", "lodge",
  "resort", "hall", "auditorium", "library", "post office", "collector",
  "municipality", "corporation", "pump", "sbi", "hdfc", "icici", "axis",
  "पोलीस", "पुलिस", "थाणे", "थाना", "अग्निशमन", "फायर", "पेट्रोल", "गॅस", "गैस",
  "बँक", "बैंक", "हॉटेल", "होटल", "दुकान", "स्टोअर", "स्टोर", "मेडिकल", "क्लिनिक",
  "शाळा", "स्कूल", "मंदिर", "मशीद", "मस्जिद", "दर्गा", "दरगाह", "चर्च",
  "गार्डन", "पार्क", "थिएटर", "सिनेमा", "पोस्ट ऑफिस",
];

// Phrases that explicitly indicate a DIFFERENT local place than the hardcoded landmark
const CONFLICTING_TERMS: Record<string, string[]> = {
  "dest-railway": [
    "police", "thane", "thana", "fire", "petrol", "fuel", "gas", "cng", "ev",
    "charging", "metro", "bus", "auto", "radio", "tv", "power", "sub", "hill",
    "weather", "पोलीस", "पुलिस", "थाणे", "थाना", "अग्निशमन", "फायर", "पेट्रोल",
    "गॅस", "गैस", "बस", "मेट्रो",
  ],
  "dest-ghati": [
    "apollo", "bajaj", "kamalnayan", "seth", "nandlal", "dhoot", "united",
    "ciigma", "hedgewar", "mgm", "apex", "city", "eye", "dental", "child",
    "children", "maternity", "care", "heart", "clinic", "private", "animal",
    "vet", "veterinary", "medicover", "sahayadri", "sahyadri",
    "अपोलो", "बजाज", "हेडगेवार", "धूत", "एमजीएम", "खाजगी", "निजी",
  ],
  "dest-cbs": [
    "cidco", "police", "fire", "railway", "train", "सिडको", "पोलीस", "पुलिस",
    "रेल्वे", "रेलवे",
  ],
  "dest-prozone": [
    "reliance", "d mart", "dmart", "big bazaar", "smart", "star", "westside",
    "lifestyle", "cannaught", "connaught",
  ],
};

// Strip harmless filler phrases when checking standalone generic nouns
function stripNavigationFillers(normalizedQuery: string): string {
  return normalizedQuery
    .replace(
      /\b(take me to|go to|navigate to|route to|directions to|i want to go to|want to go to|nearest|closest|to|the|a|an|please|near|my)\b/g,
      " "
    )
    .replace(/(मला|मुझे|जाना है|जायचे आहे|जायचे|जाना|ला|कडे|की तरफ|के पास|जवळ|नज़दीक)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Guard used on BOTH client matching and server-side validation of Gemini tool calls.
 * Prevents generic words like "police station" or area-qualified places like
 * "Kranti Chowk police station" from ever being accepted as a hardcoded landmark.
 */
export function isValidCatalogMatch(query: string | undefined, destId: string): boolean {
  if (!query) return true; // Audio-only with no transcript relies on Gemini tool choice
  const q = normalizeQuery(query);
  if (!q) return true;

  // Never hijack queries asking for a specific facility/business (police station, bank, shop, temple, etc.)
  if (SPECIFIC_FACILITY_TERMS.some((term) => hasPhrase(q, term))) {
    return false;
  }

  const conflicts = CONFLICTING_TERMS[destId];
  if (conflicts && conflicts.some((term) => hasPhrase(q, term))) {
    if (destId === "dest-railway" && !["railway", "rail", "train", "awb", "रेल्वे", "रेलवे", "ट्रेन"].some((kw) => hasPhrase(q, kw))) {
      return false;
    }
    if (destId === "dest-ghati" && !["ghati", "gmch", "government hospital", "govt hospital", "घाटी", "सरकारी रुग्णालय", "सरकारी अस्पताल"].some((kw) => hasPhrase(q, kw))) {
      return false;
    }
    if (destId === "dest-cbs" && !["cbs", "central bus", "सीबीएस", "मध्यवर्ती", "केंद्रीय"].some((kw) => hasPhrase(q, kw))) {
      return false;
    }
    if (destId === "dest-prozone" && !["prozone", "प्रोझोन", "प्रोज़ोन"].some((kw) => hasPhrase(q, kw))) {
      return false;
    }
  }
  return true;
}

export function matchDestinationByQuery(query: string): Destination | null {
  const q = normalizeQuery(query);
  if (!q) return null;
  const core = stripNavigationFillers(q);

  // 1. Check exact full destination names first
  for (const d of DESTINATIONS) {
    const exactNames = [d.name.en, d.name.mr, d.name.hi].map(normalizeQuery);
    if (exactNames.some((n) => n === q || n === core)) {
      return d;
    }
  }

  // 2. Check specific landmark keywords (longest first so "mgm hospital" beats "mgm")
  let best: { dest: Destination; len: number } | null = null;
  for (const d of DESTINATIONS) {
    if (!isValidCatalogMatch(q, d.id)) continue;
    for (const kw of d.keywords) {
      if (hasPhrase(q, kw)) {
        const len = kw.length;
        if (!best || len > best.len) best = { dest: d, len };
      }
    }
  }
  if (best) return best.dest;

  // 3. Only match generic single nouns when they are the entire place asked for
  //    (e.g. "hospital" -> Ghati, "station" -> Railway Station; NOT "police station" or "apollo hospital"!)
  for (const d of DESTINATIONS) {
    const aliases = STANDALONE_ONLY_ALIASES[d.id];
    if (!aliases || !isValidCatalogMatch(q, d.id)) continue;
    if (aliases.some((alias) => core === normalizeQuery(alias))) {
      return d;
    }
  }

  return null;
}
