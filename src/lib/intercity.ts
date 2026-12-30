import { STOPS } from "../data";
import { bearingDegrees, haversineMeters } from "./geo";
import type { JourneyOption, Lang, Stop } from "../types/transit";

export interface IntercityTarget {
  id: string;
  name: { mr: string; hi: string; en: string };
  keywords: string[];
  recommendedHub: "stop-cbs" | "stop-railway" | "stop-cidco";
  operatorNote: string;
}

export const INTERCITY_TARGETS: IntercityTarget[] = [
  {
    id: "city-pune",
    name: { mr: "पुणे", hi: "पुणे", en: "Pune" },
    keywords: ["pune", "पुणे", "poona"],
    recommendedHub: "stop-cbs",
    operatorNote: "MSRTC Shivneri/Ordinary & private buses depart frequently from CBS & CIDCO Bus Stand (confirm exact bay & live fare at counter or 1800-22-1250).",
  },
  {
    id: "city-mumbai",
    name: { mr: "मुंबई", hi: "मुंबई", en: "Mumbai" },
    keywords: ["mumbai", "bombay", "मुंबई", "csmt", "dadar"],
    recommendedHub: "stop-railway",
    operatorNote: "Direct trains (Tapovan 17618, Jan Shatabdi 12072, Devagiri 17058) from Railway Station (AWB) + MSRTC/private buses from CBS.",
  },
  {
    id: "city-nagpur",
    name: { mr: "नागपूर", hi: "नागपुर", en: "Nagpur" },
    keywords: ["nagpur", "नागपूर", "नागपुर"],
    recommendedHub: "stop-cbs",
    operatorNote: "Samruddhi Mahamarg express buses & MSRTC/private coaches from CBS & CIDCO Bus Stand.",
  },
  {
    id: "city-nashik",
    name: { mr: "नाशिक", hi: "नासिक", en: "Nashik" },
    keywords: ["nashik", "nasik", "नाशिक", "नासिक"],
    recommendedHub: "stop-cbs",
    operatorNote: "MSRTC & private buses from CBS (confirm timing at 0240-2240184).",
  },
  {
    id: "city-hyderabad",
    name: { mr: "हैदराबाद", hi: "हैदराबाद", en: "Hyderabad" },
    keywords: ["hyderabad", "secunderabad", "lingampalli", "हैदराबाद"],
    recommendedHub: "stop-railway",
    operatorNote: "Devagiri Express (17057) from Railway Station (AWB) + overnight buses from CBS.",
  },
  {
    id: "city-shirdi",
    name: { mr: "शिर्डी", hi: "शिर्डी", en: "Shirdi" },
    keywords: ["shirdi", "शिर्डी"],
    recommendedHub: "stop-cbs",
    operatorNote: "Frequent MSRTC & private buses from CBS (check enquiry 0240-2240184).",
  },
  {
    id: "city-nanded",
    name: { mr: "नांदेड", hi: "नांदेड़", en: "Nanded" },
    keywords: ["nanded", "नांदेड", "नांदेड़"],
    recommendedHub: "stop-railway",
    operatorNote: "Tapovan Express (17617) from AWB + MSRTC buses from CBS/CIDCO.",
  },
  {
    id: "city-jalna",
    name: { mr: "जालना", hi: "जालना", en: "Jalna" },
    keywords: ["jalna", "जालना"],
    recommendedHub: "stop-cbs",
    operatorNote: "Frequent MSRTC buses from CBS/CIDCO & Jan Shatabdi/Tapovan trains from AWB.",
  },
];

export function matchIntercityTarget(query: string): IntercityTarget | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  for (const c of INTERCITY_TARGETS) {
    if (c.keywords.some((kw) => q.includes(kw.toLowerCase()))) return c;
  }
  return null;
}

export function compassDirection(deg: number): string {
  const dirs = ["North", "NE", "East", "SE", "South", "SW", "West", "NW"];
  return dirs[Math.round(deg / 45) % 8] ?? "ahead";
}

export function findNearestOfKind(
  lat: number,
  lng: number,
  filterIds?: string[]
): { stop: Stop; distanceM: number; direction: string } | null {
  const pool = filterIds ? STOPS.filter((s) => filterIds.includes(s.id)) : STOPS;
  let best: { stop: Stop; distanceM: number; direction: string } | null = null;
  for (const s of pool) {
    if (s.lat === null || s.lng === null) continue;
    const d = Math.round(haversineMeters(lat, lng, s.lat, s.lng));
    if (!best || d < best.distanceM) {
      const b = bearingDegrees(lat, lng, s.lat, s.lng);
      best = { stop: s, distanceM: d, direction: compassDirection(b) };
    }
  }
  return best;
}

/**
 * Builds crystal-clear, ZERO-CONFUSION micro-steps from an exact user location (e.g. inside MIT CSN campus)
 * to the main intercity hub (CBS / CIDCO / Railway Station) for destinations like Pune, Mumbai, Nagpur.
 */
export function buildIntercityJourneyOptions(args: {
  city: IntercityTarget;
  placeLabel: string;
  originStopId: string;
  userLat?: number | null;
  userLng?: number | null;
}): JourneyOption[] {
  const { city, placeLabel, originStopId, userLat, userLng } = args;
  const hub = STOPS.find((s) => s.id === city.recommendedHub) ?? STOPS[3]!;
  const nearest =
    userLat != null && userLng != null
      ? findNearestOfKind(userLat, userLng)
      : null;

  const distToHubM =
    userLat != null && userLng != null && hub.lat !== null && hub.lng !== null
      ? Math.round(haversineMeters(userLat, userLng, hub.lat, hub.lng))
      : null;
  const distToStopM = nearest?.distanceM ?? 250;
  const walkMin = Math.max(1, Math.round(distToStopM / 75));
  const roadKm = distToHubM !== null ? Math.max(1, Number(((distToHubM * 1.3) / 1000).toFixed(1))) : null;
  const estAutoFare = roadKm !== null ? Math.round(25 + Math.max(0, roadKm - 1.5) * 18) : null;
  const estAutoMin = roadKm !== null ? Math.max(8, Math.round(roadKm * 3.8)) : null;

  const hubMapsUrl =
    userLat != null && userLng != null && hub.lat !== null && hub.lng !== null
      ? `https://www.google.com/maps/dir/?api=1&origin=${userLat},${userLng}&destination=${hub.lat},${hub.lng}&travelmode=driving`
      : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(hub.name.en + ", Chhatrapati Sambhajinagar")}&travelmode=driving`;

  const helpline =
    hub.id === "stop-railway"
      ? { num: "139", tel: "139" }
      : { num: "0240-2240184", tel: "02402240184" };

  const mkSteps = (useAuto: boolean) => [
    {
      id: `${city.id}-exit`,
      kind: "walk" as const,
      stopId: originStopId,
      walkMeters: 80,
      showTrafficWarning: true,
      instruction: {
        mr: `तुम्ही सध्या ${placeLabel} येथे आहात. इमारतीतून / कॅम्पसमधून खाली व मुख्य गेटबाहेर रस्त्यावर या.`,
        hi: `आप अभी ${placeLabel} पर हैं। बिल्डिंग/कैंपस से नीचे उतरकर मुख्य गेट के बाहर सड़क पर आएँ।`,
        en: `You are at ${placeLabel}. First walk downstairs and exit your building/campus gate to the main road.`,
      },
    },
    {
      id: `${city.id}-first-mile`,
      kind: useAuto ? ("wait" as const) : ("walk" as const),
      stopId: nearest?.stop.id ?? originStopId,
      walkMeters: useAuto ? 50 : distToStopM,
      showTrafficWarning: true,
      instruction: useAuto
        ? {
            mr: `मुख्य गेटवरून थेट ${hub.name.mr} साठी ऑटो पकडा${estAutoFare ? ` (अंदाजे ₹${estAutoFare}, ${estAutoMin} मि.)` : ""}.`,
            hi: `मुख्य गेट से सीधे ${hub.name.hi} के लिए ऑटो लें${estAutoFare ? ` (लगभग ₹${estAutoFare}, ${estAutoMin} मि.)` : ""}।`,
            en: `Take an auto from outside the gate straight to ${hub.name.en}${estAutoFare ? ` (est. ₹${estAutoFare}, ~${estAutoMin} min)` : ""}. Tap Live Map to watch your route.`,
          }
        : {
            mr: `नकाशा उघडून सुमारे ${distToStopM} मी. (${walkMin} मि.) ${nearest?.stop.name.mr ?? "जवळच्या बस थांब्या"} कडे चाला.`,
            hi: `मैप खोलकर लगभग ${distToStopM} मी. (${walkMin} मि.) ${nearest?.stop.name.hi ?? "नज़दीकी बस स्टॉप"} की ओर चलें।`,
            en: `Open Live Map and walk ${distToStopM} m (~${walkMin} min) ${nearest ? nearest.direction : "ahead"} to ${nearest?.stop.name.en ?? "the nearest bus stop"}.`,
          },
    },
    {
      id: `${city.id}-hub`,
      kind: "transfer" as const,
      stopId: hub.id,
      showTrafficWarning: true,
      instruction: {
        mr: `${hub.name.mr} मध्ये प्रवेश करा आणि "${city.name.mr}" फलाट / बे नंबरसाठी चौकशी काउंटर किंवा ${helpline.num} वर विचारा.`,
        hi: `${hub.name.hi} में अंदर जाकर "${city.name.hi}" प्लेटफ़ॉर्म / बे नंबर के लिए पूछताछ काउंटर या ${helpline.num} पर पूछें।`,
        en: `Enter ${hub.name.en}. Ask at the enquiry desk (or call ${helpline.num}) for the exact bay/platform for ${city.name.en} — don't miss it inside the terminal.`,
      },
    },
    {
      id: `${city.id}-depart`,
      kind: "board" as const,
      stopId: hub.id,
      showDriverCard: true,
      instruction: {
        mr: `${city.name.mr} बस / ट्रेनमध्ये चढा. वेळापत्रक व भाडे काउंटरवर / अधिकृत अ‍ॅपवर तपासा.`,
        hi: `${city.name.hi} की बस / ट्रेन में चढ़ें। समय व किराया काउंटर / आधिकारिक ऐप पर जाँचें।`,
        en: `Board your ${city.name.en} bus/train. ${city.operatorNote}`,
      },
    },
    {
      id: `${city.id}-share`,
      kind: "arrive" as const,
      stopId: hub.id,
      instruction: {
        mr: `निघाल्याची लिंक कुटुंबाशी शेअर करा. शुभ प्रवास!`,
        hi: `यात्रा शुरू होने की लिंक परिवार से शेयर करें। शुभ यात्रा!`,
        en: `Share your live trip link with family from the Family tab. Safe journey to ${city.name.en}!`,
      },
    },
  ];

  return [
    {
      id: `intercity-auto-${city.id}`,
      label: "easiest",
      modeSummary: `Exit → Auto → ${hub.name.en} → ${city.name.en}`,
      routeId: null,
      routeNumber: hub.id === "stop-railway" ? "RAIL" : "MSRTC",
      originStopId: nearest?.stop.id ?? originStopId,
      destinationStopId: hub.id,
      durationMin: estAutoMin,
      fareInr: estAutoFare,
      walkMeters: 80,
      transfers: 1,
      waitMin: 5,
      nextBusText: "Check live departures at hub / call helpline",
      boardingPoint: `${placeLabel} → ${hub.name.en}`,
      helplineNumber: helpline.num,
      helplineTel: helpline.tel,
      googleMapsUrl: hubMapsUrl,
      lastBus: null,
      lastBusWarning: false,
      comfortScore: 88,
      penalty: 25,
      why: {
        mr: `एकूण सर्वोत्तम · थेट ${hub.name.mr} पर्यंत कमी चालणे (${city.name.mr} साठी योग्य मुख्य स्थानक).`,
        hi: `कुल सर्वश्रेष्ठ · सीधे ${hub.name.hi} तक कम पैदल (${city.name.hi} के लिए मुख्य केंद्र)।`,
        en: `Overall best · Exit campus → auto straight to ${hub.name.en} (${roadKm ? `${roadKm} km` : "local hop"}) for ${city.name.en}. Zero confusion in a new city.`,
      },
      provenance: "estimated",
      source: "Intercity hub guidance (verify exact bus/train bay & fare at counter)",
      updatedAt: "2026-12-30",
      barriers: [],
      steps: mkSteps(true),
    },
    {
      id: `intercity-bus-${city.id}`,
      label: "cheapest",
      modeSummary: `Walk → City Bus → ${hub.name.en} → ${city.name.en}`,
      routeId: null,
      routeNumber: "BUS",
      originStopId: nearest?.stop.id ?? originStopId,
      destinationStopId: hub.id,
      durationMin: estAutoMin ? estAutoMin + 15 : 30,
      fareInr: 15,
      walkMeters: distToStopM,
      transfers: 2,
      waitMin: 15,
      nextBusText: "Est. local city bus every ~30 min (verify in Chalo)",
      boardingPoint: nearest ? `${nearest.stop.name.en} (${distToStopM} m away)` : "Nearest Smart City bus stop",
      helplineNumber: "0240-2617101",
      helplineTel: "02402617101",
      googleMapsUrl: hubMapsUrl,
      lastBus: "20:00",
      lastBusWarning: false,
      comfortScore: 68,
      penalty: 55,
      why: {
        mr: `सर्वात स्वस्त स्थानिक प्रवास · जवळच्या थांब्यावरून ${hub.name.mr} गाठा.`,
        hi: `सबसे सस्ता स्थानीय विकल्प · नज़दीकी स्टॉप से ${hub.name.hi} पहुँचें।`,
        en: `Cheapest first-mile (~₹15 city bus leg) · Walk ${distToStopM} m to nearest stop, then reach ${hub.name.en} for ${city.name.en}.`,
      },
      provenance: "estimated",
      source: "Smart City bus + intercity hub guidance",
      updatedAt: "2026-12-30",
      barriers: [],
      steps: mkSteps(false),
    },
  ];
}
