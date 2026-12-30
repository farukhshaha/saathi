import { STOPS } from "../data";
import { bearingDegrees, haversineMeters } from "./geo";
import type { JourneyOption, Stop } from "../types/transit";

export interface IntercityTarget {
  id: string;
  name: { mr: string; hi: string; en: string };
  keywords: string[];
  approxKm: number | null;
  recommendedHub: "stop-cbs" | "stop-railway" | "stop-cidco";
  operatorNote: string;
}

export const INTERCITY_TARGETS: IntercityTarget[] = [
  {
    id: "city-pune",
    name: { mr: "पुणे", hi: "पुणे", en: "Pune" },
    keywords: ["pune", "पुणे", "poona"],
    approxKm: 235,
    recommendedHub: "stop-cbs",
    operatorNote: "MSRTC Shivneri/Ordinary & private buses run from CBS & CIDCO Bus Stand (confirm exact intercity fare & bay at counter or 1800-22-1250).",
  },
  {
    id: "city-mumbai",
    name: { mr: "मुंबई", hi: "मुंबई", en: "Mumbai" },
    keywords: ["mumbai", "bombay", "मुंबई", "csmt", "dadar"],
    approxKm: 335,
    recommendedHub: "stop-railway",
    operatorNote: "Direct trains (Tapovan 17618, Jan Shatabdi 12072, Devagiri 17058) from Railway Station (AWB) + buses from CBS.",
  },
  {
    id: "city-nagpur",
    name: { mr: "नागपूर", hi: "नागपुर", en: "Nagpur" },
    keywords: ["nagpur", "नागपूर", "नागपुर"],
    approxKm: 480,
    recommendedHub: "stop-cbs",
    operatorNote: "Samruddhi Mahamarg express buses & MSRTC/private coaches from CBS & CIDCO Bus Stand.",
  },
  {
    id: "city-nashik",
    name: { mr: "नाशिक", hi: "नासिक", en: "Nashik" },
    keywords: ["nashik", "nasik", "नाशिक", "नासिक"],
    approxKm: 185,
    recommendedHub: "stop-cbs",
    operatorNote: "MSRTC & private buses from CBS (confirm fare & bay at 0240-2240184).",
  },
  {
    id: "city-hyderabad",
    name: { mr: "हैदराबाद", hi: "हैदराबाद", en: "Hyderabad" },
    keywords: ["hyderabad", "secunderabad", "lingampalli", "हैदराबाद"],
    approxKm: 550,
    recommendedHub: "stop-railway",
    operatorNote: "Devagiri Express (17057) from Railway Station (AWB) + overnight buses from CBS.",
  },
  {
    id: "city-shirdi",
    name: { mr: "शिर्डी", hi: "शिर्डी", en: "Shirdi" },
    keywords: ["shirdi", "शिर्डी"],
    approxKm: 105,
    recommendedHub: "stop-cbs",
    operatorNote: "Frequent MSRTC & private buses from CBS (check enquiry 0240-2240184).",
  },
  {
    id: "city-nanded",
    name: { mr: "नांदेड", hi: "नांदेड़", en: "Nanded" },
    keywords: ["nanded", "नांदेड", "नांदेड़"],
    approxKm: 260,
    recommendedHub: "stop-railway",
    operatorNote: "Tapovan Express (17617) from AWB + MSRTC buses from CBS/CIDCO.",
  },
  {
    id: "city-jalna",
    name: { mr: "जालना", hi: "जालना", en: "Jalna" },
    keywords: ["jalna", "जालना"],
    approxKm: 65,
    recommendedHub: "stop-cbs",
    operatorNote: "Frequent MSRTC buses from CBS/CIDCO & trains from AWB.",
  },
  {
    id: "city-delhi",
    name: { mr: "दिल्ली", hi: "दिल्ली", en: "Delhi" },
    keywords: ["delhi", "new delhi", "दिल्ली"],
    approxKm: 1180,
    recommendedHub: "stop-railway",
    operatorNote: "Long-distance rail from Railway Station (AWB) or connecting flights/trains (verify live fare on IRCTC / 139).",
  },
  {
    id: "city-bengaluru",
    name: { mr: "बेंगळुरू", hi: "बेंगलुरु", en: "Bengaluru" },
    keywords: ["bengaluru", "bangalore", "बेंगलुरु", "बेंगळुरू"],
    approxKm: 850,
    recommendedHub: "stop-railway",
    operatorNote: "Long-distance trains via Manmad/Secunderabad or private sleeper buses (check IRCTC / 139).",
  },
  {
    id: "city-kolkata",
    name: { mr: "कोलकाता", hi: "कोलकाता", en: "Kolkata" },
    keywords: ["kolkata", "calcutta", "कोलकाता"],
    approxKm: 1550,
    recommendedHub: "stop-railway",
    operatorNote: "Long-distance connecting trains from Railway Station (AWB) (check IRCTC / 139).",
  },
];

export function matchIntercityTarget(query: string): IntercityTarget | null {
  const q = query
    .trim()
    .toLowerCase()
    .replace(/[.,!?;:'"()[\]{}]/g, " ")
    .replace(/\s+/g, " ");
  if (!q) return null;
  // "Delhi Gate" is a local landmark inside Chhatrapati Sambhajinagar, NOT New Delhi city!
  if (q.includes("delhi gate") || q.includes("दिल्ली गेट")) return null;
  for (const c of INTERCITY_TARGETS) {
    const matched = c.keywords.some((kw) => {
      const k = kw.toLowerCase();
      if (/^[\x00-\x7F]+$/.test(k)) {
        const esc = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return new RegExp(`(?:^|\\s)${esc}(?:\\s|$)`).test(q);
      }
      return q.includes(k);
    });
    if (matched) return c;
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
 * Honest intercity guidance: NEVER labels a ₹15 local city bus fare as the total fare to another city!
 * Shows local leg cost separately inside step instructions and sets total intercity fareInr = null ("Not known").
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
    userLat != null && userLng != null ? findNearestOfKind(userLat, userLng) : null;

  const distToHubM =
    userLat != null && userLng != null && hub.lat !== null && hub.lng !== null
      ? Math.round(haversineMeters(userLat, userLng, hub.lat, hub.lng))
      : null;
  const distToStopM = nearest?.distanceM ?? 250;
  const walkMin = Math.max(1, Math.round(distToStopM / 75));
  const roadKm =
    distToHubM !== null ? Math.max(1, Number(((distToHubM * 1.3) / 1000).toFixed(1))) : null;
  const estLocalAutoFare =
    roadKm !== null ? Math.max(10, Math.round(roadKm * 10)) : null; // ₹10/km rule
  const estLocalAutoMin = roadKm !== null ? Math.max(8, Math.round(roadKm * 3.8)) : null;

  const hubMapsUrl =
    userLat != null && userLng != null && hub.lat !== null && hub.lng !== null
      ? `https://www.google.com/maps/dir/?api=1&origin=${userLat},${userLng}&destination=${hub.lat},${hub.lng}&travelmode=driving`
      : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
          hub.name.en + ", Chhatrapati Sambhajinagar"
        )}&travelmode=driving`;

  const helpline =
    hub.id === "stop-railway"
      ? { num: "139", tel: "139" }
      : { num: "0240-2240184", tel: "02402240184" };

  const kmText = city.approxKm ? ` (~${city.approxKm} km away)` : "";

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
            mr: `स्थानिक टप्पा: मुख्य गेटवरून थेट ${hub.name.mr} साठी ऑटो पकडा${estLocalAutoFare ? ` (फक्त स्थानिक ऑटो अंदाजे ₹${estLocalAutoFare}, ~${estLocalAutoMin} मि.)` : ""}.`,
            hi: `स्थानीय चरण: मुख्य गेट से सीधे ${hub.name.hi} के लिए ऑटो लें${estLocalAutoFare ? ` (सिर्फ़ स्थानीय ऑटो लगभग ₹${estLocalAutoFare}, ~${estLocalAutoMin} मि.)` : ""}।`,
            en: `Local leg only: Take an auto straight to ${hub.name.en}${estLocalAutoFare ? ` (est. local auto ₹${estLocalAutoFare}, ~${estLocalAutoMin} min)` : ""}.`,
          }
        : {
            mr: `स्थानिक टप्पा: ${distToStopM} मी. (${walkMin} मि.) ${nearest?.stop.name.mr ?? "जवळच्या बस थांब्या"} कडे चाला व स्थानिक बसने (~₹10–₹20) ${hub.name.mr} गाठा.`,
            hi: `स्थानीय चरण: ${distToStopM} मी. (${walkMin} मि.) ${nearest?.stop.name.hi ?? "नज़दीकी बस स्टॉप"} तक चलें और लोकल बस (~₹10–₹20) से ${hub.name.hi} पहुँचें।`,
            en: `Local leg only: Walk ${distToStopM} m (~${walkMin} min) ${nearest ? nearest.direction : "ahead"} to ${nearest?.stop.name.en ?? "nearest bus stop"}, then take a city bus (~₹10–₹20 local leg) to ${hub.name.en}.`,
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
        en: `Inside ${hub.name.en}, follow signs or ask enquiry (${helpline.num}) for the exact bay/platform for ${city.name.en}${kmText}.`,
      },
    },
    {
      id: `${city.id}-depart`,
      kind: "board" as const,
      stopId: hub.id,
      showDriverCard: true,
      instruction: {
        mr: `${city.name.mr} साठीचे तिकीट व वेळापत्रक काउंटरवर / IRCTC / MSRTC वर तपासा (स्थानिक ऑटो/बस भाडे वेगळे आहे).`,
        hi: `${city.name.hi} का असली टिकट किराया व समय काउंटर / IRCTC / MSRTC पर जाँचें (स्थानीय ऑटो/बस किराया अलग है)।`,
        en: `Intercity leg to ${city.name.en}${kmText}: check actual ticket fare & live seat timing on IRCTC/MSRTC/redBus. ${city.operatorNote}`,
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
      modeSummary: `Auto to ${hub.name.en} → ${city.name.en}${kmText}`,
      routeId: null,
      routeNumber: hub.id === "stop-railway" ? "RAIL" : "MSRTC",
      originStopId: nearest?.stop.id ?? originStopId,
      destinationStopId: hub.id,
      durationMin: null,
      fareInr: null, // Honest! Never fake total intercity fare!
      walkMeters: 80,
      transfers: 1,
      waitMin: 5,
      nextBusText: `Check ${city.name.en} live departures via ${helpline.num} / NTES / MSRTC`,
      boardingPoint: `${placeLabel} → Auto → ${hub.name.en}`,
      helplineNumber: helpline.num,
      helplineTel: helpline.tel,
      googleMapsUrl: `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(placeLabel)}&destination=${encodeURIComponent(city.name.en + ", India")}&travelmode=transit`,
      lastBus: null,
      lastBusWarning: false,
      comfortScore: 86,
      penalty: 25,
      why: {
        mr: `एकूण सर्वोत्तम (8.6/10) · स्थानिक ऑटो फक्त ${hub.name.mr} पर्यंत (${estLocalAutoFare ? `~₹${estLocalAutoFare}` : "अंदाजित"}). ${city.name.mr} तिकीट भाडे वेगळे आहे.`,
        hi: `कुल सर्वश्रेष्ठ (8.6/10) · स्थानीय ऑटो सिर्फ़ ${hub.name.hi} तक (${estLocalAutoFare ? `~₹${estLocalAutoFare}` : "अनुमानित"})। ${city.name.hi} टिकट किराया अलग है।`,
        en: `Overall best (8.6/10) · Local leg: auto to ${hub.name.en} (${estLocalAutoFare ? `est. ₹${estLocalAutoFare}` : "est."}). Total ticket fare to ${city.name.en}${kmText} is separate — check IRCTC/MSRTC/Google Maps.`,
      },
      provenance: "estimated",
      source: "Door-to-hub guidance (intercity fare & timing not known — check official operator)",
      updatedAt: "2026-12-30",
      barriers: [],
      steps: mkSteps(true),
    },
    {
      id: `intercity-bus-${city.id}`,
      label: "cheapest",
      modeSummary: `City Bus to ${hub.name.en} → ${city.name.en}${kmText}`,
      routeId: null,
      routeNumber: "BUS",
      originStopId: nearest?.stop.id ?? originStopId,
      destinationStopId: hub.id,
      durationMin: null,
      fareInr: null, // Honest! Never fake ₹15 for a 1000 km trip!
      walkMeters: distToStopM,
      transfers: 2,
      waitMin: 15,
      nextBusText: `Local leg every ~30 min; check ${city.name.en} train/bus timing at ${helpline.num}`,
      boardingPoint: nearest ? `${nearest.stop.name.en} (${distToStopM} m away) → ${hub.name.en}` : hub.name.en,
      helplineNumber: helpline.num,
      helplineTel: helpline.tel,
      googleMapsUrl: hubMapsUrl,
      lastBus: "20:00",
      lastBusWarning: false,
      comfortScore: 68,
      penalty: 55,
      why: {
        mr: `सर्वात स्वस्त स्थानिक टप्पा · फक्त ${hub.name.mr} पर्यंत शहर बस (~₹10–₹20). ${city.name.mr} ला जाण्याचे मुख्य तिकीट वेगळे.`,
        hi: `सबसे सस्ता स्थानीय चरण · सिर्फ़ ${hub.name.hi} तक लोकल बस (~₹10–₹20)। ${city.name.hi} का मुख्य टिकट अलग।`,
        en: `Cheapest local leg (~₹10–₹20 city bus to ${hub.name.en}). Main intercity ticket fare to ${city.name.en}${kmText} is Not known — check IRCTC/MSRTC/Google Maps.`,
      },
      provenance: "estimated",
      source: "Local bus-to-hub guidance (intercity fare & timing not known)",
      updatedAt: "2026-12-30",
      barriers: [],
      steps: mkSteps(false),
    },
  ];
}
