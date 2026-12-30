import { ROUTES, SAMPLE_BARRIERS, STOP_BY_ID, lookupAutoFare } from "../data";
import { haversineMeters } from "../lib/geo";
import type {
  BarrierReport,
  JourneyOption,
  JourneyStep,
  RiderProfile,
  Route,
  Stop,
} from "../types/transit";
import { computePenalty, penaltyToComfortScore } from "./scorer";

export interface FindRoutesInput {
  originStopId: string;
  destinationStopId: string;
  profile: RiderProfile;
  maxWalkMeters?: number;
  now?: Date;
  barriers?: BarrierReport[];
  excludeRouteIds?: string[];
}

function parseHHMM(hhmm: string | null): number | null {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return (h ?? 0) * 60 + (m ?? 0);
}

function checkLastBusWarning(lastBus: string | null, now: Date): boolean {
  const lastMin = parseHHMM(lastBus);
  if (lastMin === null) return false;
  const curMin = now.getHours() * 60 + now.getMinutes();
  return curMin >= lastMin - 25;
}

function computeNextDeparture(
  firstBus: string | null,
  lastBus: string | null,
  frequencyMin: number | null,
  now: Date
): { nextBusInMin: number | null; nextBusText: string } {
  const start = parseHHMM(firstBus);
  const end = parseHHMM(lastBus);
  if (start === null || end === null || !frequencyMin || frequencyMin <= 0) {
    return { nextBusInMin: null, nextBusText: "Not known — call enquiry" };
  }
  const cur = now.getHours() * 60 + now.getMinutes();
  if (cur < start) {
    const mins = start - cur;
    return { nextBusInMin: mins, nextBusText: `First bus at ${firstBus} (~${mins} min)` };
  }
  if (cur > end) {
    return { nextBusInMin: null, nextBusText: `Ended (${lastBus}) — try Auto` };
  }
  const elapsed = cur - start;
  const rem = frequencyMin - (elapsed % frequencyMin);
  const wait = rem === frequencyMin ? 0 : rem;
  return {
    nextBusInMin: wait,
    nextBusText: wait === 0 ? "Due now (scheduled est.)" : `~${wait} min (scheduled est.)`,
  };
}

function buildGoogleMapsDirUrl(
  origin?: Stop,
  dest?: Stop,
  mode: "transit" | "driving" | "walking" = "transit"
): string {
  if (origin?.lat && origin?.lng && dest?.lat && dest?.lng) {
    return `https://www.google.com/maps/dir/?api=1&origin=${origin.lat},${origin.lng}&destination=${dest.lat},${dest.lng}&travelmode=${mode}`;
  }
  const q = encodeURIComponent(`${dest?.name.en ?? "Chhatrapati Sambhajinagar"}, Maharashtra`);
  return `https://www.google.com/maps/dir/?api=1&destination=${q}&travelmode=${mode}`;
}

function getOperatorHelpline(operator: Route["operator"]): { number: string; tel: string } {
  if (operator === "Smart City Bus") return { number: "0240-2617101", tel: "02402617101" };
  if (operator === "MSRTC") return { number: "1800-22-1250", tel: "1800221250" };
  return { number: "139", tel: "139" };
}

function stopDistanceMeters(a?: Stop, b?: Stop): number {
  if (!a || !b || a.lat === null || a.lng === null || b.lat === null || b.lng === null) {
    return 1800;
  }
  return Math.round(haversineMeters(a.lat, a.lng, b.lat, b.lng));
}

function segmentBarriers(stopIds: string[], allBarriers: BarrierReport[]): BarrierReport[] {
  const set = new Set(stopIds);
  return allBarriers.filter((b) => set.has(b.stopId));
}

function buildBusSteps(
  route: Route,
  origin: Stop,
  dest: Stop,
  stopsBetween: Stop[],
  walkMeters: number
): JourneyStep[] {
  const steps: JourneyStep[] = [
    {
      id: `${route.id}-walk`,
      kind: "walk",
      stopId: origin.id,
      walkMeters,
      showTrafficWarning: true,
      instruction: {
        mr: `${origin.name.mr} बस थांब्याकडे हळू चाला (सुमारे ${walkMeters} मी.).`,
        hi: `${origin.name.hi} बस स्टॉप की ओर चलें (लगभग ${walkMeters} मी.).`,
        en: `Walk carefully to ${origin.name.en} bus stop (about ${walkMeters} m).`,
      },
    },
    {
      id: `${route.id}-wait`,
      kind: "wait",
      stopId: origin.id,
      routeNumber: route.number,
      showBusCheck: true,
      durationMin: route.frequencyMin ? Math.round(route.frequencyMin / 2) : null,
      instruction: {
        mr: `${route.number} बसची वाट पहा. बस बोर्ड तपासण्यासाठी कॅमेरा वापरा.`,
        hi: `${route.number} बस का इंतज़ार करें। बोर्ड जाँचने के लिए कैमरा खोलें।`,
        en: `Wait for ${route.number}. Use the camera button to check the bus board.`,
      },
    },
    {
      id: `${route.id}-board`,
      kind: "board",
      stopId: origin.id,
      routeNumber: route.number,
      fareInr: route.fareInr,
      showDriverCard: true,
      instruction: {
        mr: `${route.number} मध्ये चढा. भाडे: ${route.fareInr !== null ? `₹${route.fareInr}` : "माहिती नाही"}. ड्रायव्हर कार्ड दाखवा.`,
        hi: `${route.number} में चढ़ें। किराया: ${route.fareInr !== null ? `₹${route.fareInr}` : "पता नहीं"}। ड्राइवर कार्ड दिखाएँ।`,
        en: `Board ${route.number}. Fare: ${route.fareInr !== null ? `₹${route.fareInr}` : "Not known"}. Show Driver Card if needed.`,
      },
    },
    {
      id: `${route.id}-ride`,
      kind: "ride",
      stopId: dest.id,
      routeNumber: route.number,
      showDriverCard: true,
      instruction: {
        mr: `${stopsBetween.length} थांबे पुढे जा. ${dest.name.mr} आल्यावर उतरा.`,
        hi: `${stopsBetween.length} स्टॉप आगे जाएँ। ${dest.name.hi} आने पर उतरें।`,
        en: `Ride ${Math.max(1, stopsBetween.length - 1)} stops and get off at ${dest.name.en}.`,
      },
    },
    {
      id: `${route.id}-arrive`,
      kind: "arrive",
      stopId: dest.id,
      showTrafficWarning: true,
      instruction: {
        mr: `${dest.name.mr} येथे पोहोचलात. रस्ता ओलांडताना सावध रहा.`,
        hi: `${dest.name.hi} पहुँच गए। सड़क पार करते समय सावधान रहें।`,
        en: `Arrive at ${dest.name.en}. Watch traffic when crossing to the entrance.`,
      },
    },
  ];
  return steps;
}

export function findAndRankRoutes(input: FindRoutesInput): JourneyOption[] {
  const origin = STOP_BY_ID[input.originStopId];
  const dest = STOP_BY_ID[input.destinationStopId];
  if (!origin || !dest) return [];

  const now = input.now ?? new Date();
  const barriers = input.barriers ?? SAMPLE_BARRIERS;
  const excluded = new Set(input.excludeRouteIds ?? []);
  const candidates: JourneyOption[] = [];

  if (origin.id === dest.id) {
    const step: JourneyStep = {
      id: "same-stop",
      kind: "arrive",
      stopId: dest.id,
      showTrafficWarning: true,
      instruction: {
        mr: `तुम्ही आधीच ${dest.name.mr} जवळ आहात.`,
        hi: `आप पहले से ${dest.name.hi} के पास हैं।`,
        en: `You are already near ${dest.name.en}.`,
      },
    };
    return [
      {
        id: "already-here",
        label: "easiest",
        modeSummary: "Walk",
        routeId: null,
        routeNumber: null,
        originStopId: origin.id,
        destinationStopId: dest.id,
        durationMin: 3,
        fareInr: 0,
        walkMeters: 120,
        transfers: 0,
        waitMin: 0,
        lastBus: null,
        lastBusWarning: false,
        comfortScore: 95,
        penalty: 10,
        why: {
          mr: "तुम्ही आधीच या ठिकाणाजवळ आहात.",
          hi: "आप पहले से इस जगह के पास हैं।",
          en: "You are already at this landmark.",
        },
        provenance: "estimated",
        source: "Local distance calculation",
        updatedAt: "2026-12-30",
        barriers: [],
        steps: [step],
      },
    ];
  }

  // 1. Direct Smart City Bus / MSRTC routes
  for (const route of ROUTES) {
    if (excluded.has(route.id)) continue;
    const iFrom = route.stopIds.indexOf(origin.id);
    const iTo = route.stopIds.indexOf(dest.id);
    if (iFrom === -1 || iTo === -1 || iFrom === iTo) continue;

    const sliceIds =
      iFrom < iTo
        ? route.stopIds.slice(iFrom, iTo + 1)
        : route.stopIds.slice(iTo, iFrom + 1).reverse();
    const stopsBetween = sliceIds.map((id) => STOP_BY_ID[id]).filter((s): s is Stop => Boolean(s));
    const walkMeters = 180;
    const waitMin = route.frequencyMin ? Math.round(route.frequencyMin / 2) : null;
    const hopRatio = Math.max(0.35, (sliceIds.length - 1) / Math.max(1, route.stopIds.length - 1));
    const durationMin = route.avgTravelMin
      ? Math.round(route.avgTravelMin * hopRatio) + (waitMin ?? 12) + 4
      : null;
    const activeBarriers = segmentBarriers(sliceIds, barriers);
    const unknownAccessCount = stopsBetween.filter(
      (s) => s.wheelchairAccessible === "unknown"
    ).length > 0 ? 1 : 0;

    const penalty = computePenalty(
      {
        walkMeters,
        transfers: 0,
        waitMin,
        fareInr: route.fareInr,
        durationMin,
        barriers: activeBarriers,
        unknownAccessCount,
      },
      input.profile
    );

    const nextDep = computeNextDeparture(route.firstBus, route.lastBus, route.frequencyMin, now);
    const helpline = getOperatorHelpline(route.operator);

    candidates.push({
      id: `direct-${route.id}`,
      label: "cheapest",
      modeSummary: `${route.operator} ${route.number}`,
      routeId: route.id,
      routeNumber: route.number,
      originStopId: origin.id,
      destinationStopId: dest.id,
      durationMin,
      fareInr: route.fareInr,
      walkMeters,
      transfers: 0,
      waitMin,
      nextBusInMin: nextDep.nextBusInMin,
      nextBusText: nextDep.nextBusText,
      boardingPoint: `${origin.name.en} (check platform/bay board)`,
      helplineNumber: helpline.number,
      helplineTel: helpline.tel,
      googleMapsUrl: buildGoogleMapsDirUrl(origin, dest, "transit"),
      lastBus: route.lastBus,
      lastBusWarning: checkLastBusWarning(route.lastBus, now),
      comfortScore: penaltyToComfortScore(penalty),
      penalty,
      why: {
        mr:
          activeBarriers.length > 0
            ? `थेट बस आहे, पण वाटेत ${activeBarriers.length} अडचणीची नोंद आहे.${input.profile === "wheelchair" && unknownAccessCount > 0 ? " रॅम्पची माहिती नाही — थांब्यावर तपासा." : ""}`
            : `थेट बस (${route.number}), एकही बदल नाही, कमी चालणे.${input.profile === "wheelchair" && unknownAccessCount > 0 ? " रॅम्पची माहिती नाही — थांब्यावर तपासा." : ""}`,
        hi:
          activeBarriers.length > 0
            ? `सीधी बस है, लेकिन रास्ते में ${activeBarriers.length} रिपोर्ट की गई समस्या है।${input.profile === "wheelchair" && unknownAccessCount > 0 ? " रैंप की जानकारी पता नहीं — स्टॉप पर जाँचें।" : ""}`
            : `सीधी बस (${route.number}), कोई बदल नहीं, कम पैदल चलना।${input.profile === "wheelchair" && unknownAccessCount > 0 ? " रैंप की जानकारी पता नहीं — स्टॉप पर जाँचें।" : ""}`,
        en:
          activeBarriers.length > 0
            ? `Direct bus (${route.number}), but ${activeBarriers.length} barrier note(s) on corridor.${input.profile === "wheelchair" && unknownAccessCount > 0 ? " Step-free access: Not known — verify at stop." : ""}`
            : `Direct bus (${route.number}) with 0 transfers and short walking.${input.profile === "wheelchair" && unknownAccessCount > 0 ? " Step-free access: Not known — verify at stop." : ""}`,
      },
      provenance: route.provenance,
      source: route.source,
      updatedAt: route.updatedAt,
      barriers: activeBarriers,
      steps: buildBusSteps(route, origin, dest, stopsBetween, walkMeters),
    });
  }

  // 2. Single-transfer bus routes (BFS 1-hop)
  for (const r1 of ROUTES) {
    if (excluded.has(r1.id)) continue;
    const i1From = r1.stopIds.indexOf(origin.id);
    if (i1From === -1) continue;
    for (const r2 of ROUTES) {
      if (r2.id === r1.id || excluded.has(r2.id)) continue;
      const i2To = r2.stopIds.indexOf(dest.id);
      if (i2To === -1) continue;
      const hubId = r1.stopIds.find((id) => id !== origin.id && id !== dest.id && r2.stopIds.includes(id));
      if (!hubId) continue;
      const hub = STOP_BY_ID[hubId];
      if (!hub) continue;

      const idKey = `xfer-${r1.id}-${hubId}-${r2.id}`;
      if (candidates.some((c) => c.id === idKey)) continue;

      const walkMeters = 320;
      const fareInr =
        r1.fareInr !== null && r2.fareInr !== null ? r1.fareInr + r2.fareInr : null;
      const waitMin =
        r1.frequencyMin && r2.frequencyMin
          ? Math.round((r1.frequencyMin + r2.frequencyMin) / 4)
          : null;
      const durationMin =
        r1.avgTravelMin && r2.avgTravelMin
          ? Math.round((r1.avgTravelMin + r2.avgTravelMin) * 0.55) + (waitMin ?? 18) + 6
          : null;
      const activeBarriers = segmentBarriers([origin.id, hubId, dest.id], barriers);
      const penalty = computePenalty(
        {
          walkMeters,
          transfers: 1,
          waitMin,
          fareInr,
          durationMin,
          barriers: activeBarriers,
          unknownAccessCount: 1,
        },
        input.profile
      );

      const nextDepX = computeNextDeparture(r1.firstBus, r1.lastBus, r1.frequencyMin, now);
      const helpX = getOperatorHelpline(r1.operator);

      candidates.push({
        id: idKey,
        label: "cheapest",
        modeSummary: `${r1.number} → ${r2.number}`,
        routeId: r1.id,
        routeNumber: `${r1.number} → ${r2.number}`,
        originStopId: origin.id,
        destinationStopId: dest.id,
        durationMin,
        fareInr,
        walkMeters,
        transfers: 1,
        waitMin,
        nextBusInMin: nextDepX.nextBusInMin,
        nextBusText: nextDepX.nextBusText,
        boardingPoint: `${origin.name.en} → change at ${hub.name.en}`,
        helplineNumber: helpX.number,
        helplineTel: helpX.tel,
        googleMapsUrl: buildGoogleMapsDirUrl(origin, dest, "transit"),
        lastBus: r2.lastBus ?? r1.lastBus,
        lastBusWarning: checkLastBusWarning(r2.lastBus ?? r1.lastBus, now),
        comfortScore: penaltyToComfortScore(penalty),
        penalty,
        why: {
          mr: `${hub.name.mr} येथे १ बस बदलावी लागेल.`,
          hi: `${hub.name.hi} पर 1 बस बदलनी होगी।`,
          en: `Requires 1 bus change at ${hub.name.en}.`,
        },
        provenance: "estimated",
        source: "Combined Smart City corridor estimate",
        updatedAt: "2026-12-30",
        barriers: activeBarriers,
        steps: [
          {
            id: `${idKey}-s1`,
            kind: "walk",
            stopId: origin.id,
            walkMeters: 160,
            showTrafficWarning: true,
            instruction: {
              mr: `${origin.name.mr} थांब्याकडे जा (सुमारे १६० मी.).`,
              hi: `${origin.name.hi} स्टॉप पर जाएँ (लगभग 160 मी.).`,
              en: `Walk to ${origin.name.en} stop (about 160 m).`,
            },
          },
          {
            id: `${idKey}-s2`,
            kind: "board",
            stopId: origin.id,
            routeNumber: r1.number,
            fareInr: r1.fareInr,
            showBusCheck: true,
            instruction: {
              mr: `${r1.number} मध्ये चढा आणि ${hub.name.mr} ला उतरा.`,
              hi: `${r1.number} में चढ़ें और ${hub.name.hi} पर उतरें।`,
              en: `Board ${r1.number} and get off at ${hub.name.en}.`,
            },
          },
          {
            id: `${idKey}-s3`,
            kind: "transfer",
            stopId: hubId,
            routeNumber: r2.number,
            showTrafficWarning: true,
            showBusCheck: true,
            instruction: {
              mr: `${hub.name.mr} येथे ${r2.number} बस पकडा.`,
              hi: `${hub.name.hi} पर ${r2.number} बस पकड़ें।`,
              en: `Change at ${hub.name.en} to bus ${r2.number}.`,
            },
          },
          {
            id: `${idKey}-s4`,
            kind: "ride",
            stopId: dest.id,
            routeNumber: r2.number,
            showDriverCard: true,
            instruction: {
              mr: `${dest.name.mr} येथे उतरा. ड्रायव्हर कार्ड दाखवा.`,
              hi: `${dest.name.hi} पर उतरें। ड्राइवर कार्ड दिखाएँ।`,
              en: `Get off at ${dest.name.en}. Show Driver Card if needed.`,
            },
          },
          {
            id: `${idKey}-s5`,
            kind: "arrive",
            stopId: dest.id,
            showTrafficWarning: true,
            instruction: {
              mr: `${dest.name.mr} येथे पोहोचलात.`,
              hi: `${dest.name.hi} पहुँच गए।`,
              en: `You have arrived at ${dest.name.en}.`,
            },
          },
        ],
      });
    }
  }

  // 3. Direct Auto-rickshaw option (door-to-door comfort fallback, especially good for knee pain / missed bus)
  const knownAuto = lookupAutoFare(origin.id, dest.id);
  const distM = stopDistanceMeters(origin, dest);
  const roadKm = knownAuto?.distanceKm ?? Math.max(0.8, Number(((distM * 1.28) / 1000).toFixed(1)));
  const autoFare = knownAuto?.fareInr ?? Math.round(25 + Math.max(0, roadKm - 1.5) * 18); // Estimated meter heuristic
  const autoDuration = knownAuto?.durationMin ?? Math.max(6, Math.round(roadKm * 3.8));
  const autoSource = knownAuto?.source ?? "Distance estimate — confirm meter fare with driver";
  const autoWalk = 40;
  const autoBarriers: BarrierReport[] = [];
  const autoPenalty = computePenalty(
    {
      walkMeters: autoWalk,
      transfers: 0,
      waitMin: 3,
      fareInr: autoFare,
      durationMin: autoDuration,
      barriers: autoBarriers,
      unknownAccessCount: 0,
    },
    input.profile
  );

  candidates.push({
    id: `auto-${origin.id}-${dest.id}`,
    label: "fastest",
    modeSummary: "Auto-rickshaw",
    routeId: null,
    routeNumber: "AUTO",
    originStopId: origin.id,
    destinationStopId: dest.id,
    durationMin: autoDuration,
    fareInr: autoFare,
    walkMeters: autoWalk,
    transfers: 0,
    waitMin: 3,
    nextBusInMin: 3,
    nextBusText: "On demand (~2–5 min wait)",
    boardingPoint: `Main stand near ${origin.name.en}`,
    helplineNumber: "112",
    helplineTel: "112",
    googleMapsUrl: buildGoogleMapsDirUrl(origin, dest, "driving"),
    lastBus: null,
    lastBusWarning: false,
    comfortScore: penaltyToComfortScore(autoPenalty),
    penalty: autoPenalty,
    why: {
      mr: `थेट दारापर्यंत ऑटो (अंदाजे ${roadKm} कि.मी.), जवळजवळ चालणे नाही.`,
      hi: `सीधा ऑटो (लगभग ${roadKm} कि.मी.), लगभग पैदल चलना नहीं।`,
      en: `Direct door-to-door auto (~${roadKm} km) with almost no walking.`,
    },
    provenance: "estimated",
    source: autoSource,
    updatedAt: "2026-12-30",
    barriers: [],
    steps: [
      {
        id: "auto-wait",
        kind: "wait",
        stopId: origin.id,
        durationMin: 3,
        instruction: {
          mr: `${origin.name.mr} येथून ऑटो पकडा (अंदाजे भाडे ₹${autoFare} — आधी विचारून घ्या).`,
          hi: `${origin.name.hi} से ऑटो लें (अनुमानित किराया ₹${autoFare} — पहले पूछ लें).`,
          en: `Take an auto from ${origin.name.en} (est. ₹${autoFare} — confirm fare before boarding).`,
        },
      },
      {
        id: "auto-ride",
        kind: "ride",
        stopId: dest.id,
        showDriverCard: true,
        instruction: {
          mr: `ड्रायव्हरला "${dest.name.mr}" कार्ड दाखवा.`,
          hi: `ड्राइवर को "${dest.name.mr}" कार्ड दिखाएँ।`,
          en: `Show the Marathi Driver Card for ${dest.name.en}.`,
        },
      },
      {
        id: "auto-arrive",
        kind: "arrive",
        stopId: dest.id,
        showTrafficWarning: true,
        instruction: {
          mr: `${dest.name.mr} प्रवेशद्वारावर उतरा. रस्ता ओलांडताना काळजी घ्या.`,
          hi: `${dest.name.hi} गेट पर उतरें। सड़क पार करते समय सावधान रहें।`,
          en: `Step off at ${dest.name.en} gate. Check traffic before crossing.`,
        },
      },
    ],
  });

  // Select 3 sensible best cards: Fastest, Cheapest, and Easiest
  // Assign Fastest & Cheapest first so a slow transfer never gets mislabelled "Fastest"
  const sortedEasiest = [...candidates].sort((a, b) => a.penalty - b.penalty);
  const sortedCheapest = [...candidates].sort(
    (a, b) => (a.fareInr ?? 999) - (b.fareInr ?? 999) || a.penalty - b.penalty
  );
  const sortedFastest = [...candidates].sort(
    (a, b) => (a.durationMin ?? 999) - (b.durationMin ?? 999) || a.penalty - b.penalty
  );

  const picked = new Set<string>();
  const pickUnique = (list: JourneyOption[], label: JourneyOption["label"]): JourneyOption | null => {
    const first = list.find((c) => !picked.has(c.id)) ?? list[0] ?? null;
    if (!first) return null;
    picked.add(first.id);
    return { ...first, label };
  };

  const out: JourneyOption[] = [];
  const bestFastest = sortedFastest[0] ?? null;
  const bestCheapest = sortedCheapest[0] ?? null;
  const bestEasiest = sortedEasiest[0] ?? null;

  if (bestEasiest) {
    picked.add(bestEasiest.id);
    out.push({ ...bestEasiest, label: "easiest" });
  }
  if (bestCheapest && !picked.has(bestCheapest.id)) {
    picked.add(bestCheapest.id);
    out.push({ ...bestCheapest, label: "cheapest" });
  } else {
    const alt = pickUnique(sortedCheapest, "cheapest");
    if (alt) out.push(alt);
  }
  // Only add a 3rd card if it's genuinely competitive (< 1.6x slowest of top 2)
  const third = sortedFastest.find(
    (c) => !picked.has(c.id) && (c.durationMin ?? 999) <= Math.max(35, (bestCheapest?.durationMin ?? 30) * 1.4)
  );
  if (third) {
    picked.add(third.id);
    out.push({ ...third, label: "fastest" });
  } else if (bestFastest && bestFastest.id !== bestEasiest?.id && !picked.has(bestFastest.id)) {
    picked.add(bestFastest.id);
    out.push({ ...bestFastest, label: "fastest" });
  }

  // Attach clear human-readable Cheapest / Fastest / Overall Best reasons to every card
  const minFare = Math.min(...out.map((o) => o.fareInr ?? 9999));
  const minTime = Math.min(...out.map((o) => o.durationMin ?? 9999));
  const minWalk = Math.min(...out.map((o) => o.walkMeters));
  const bestComfort = Math.max(...out.map((o) => o.comfortScore));

  return out.map((o) => {
    const tagsEn: string[] = [];
    const tagsMr: string[] = [];
    const tagsHi: string[] = [];
    const isBest = o.comfortScore === bestComfort;
    const isCheapest = o.fareInr !== null && o.fareInr === minFare;
    const isFastest = o.durationMin !== null && o.durationMin === minTime;
    const isLeastWalk = o.walkMeters === minWalk;

    if (isBest) {
      const c10 = (o.comfortScore / 10).toFixed(1);
      tagsEn.push(`Overall best (${c10}/10)`);
      tagsMr.push(`एकूण सर्वोत्तम (${c10}/10)`);
      tagsHi.push(`कुल मिलाकर सबसे अच्छा (${c10}/10)`);
    }
    if (isCheapest) {
      tagsEn.push(`Cheapest (₹${o.fareInr})`);
      tagsMr.push(`सर्वात स्वस्त (₹${o.fareInr})`);
      tagsHi.push(`सबसे सस्ता (₹${o.fareInr})`);
    }
    if (isFastest) {
      tagsEn.push(`Fastest (${o.durationMin} min)`);
      tagsMr.push(`सर्वात जलद (${o.durationMin} मि.)`);
      tagsHi.push(`सबसे तेज़ (${o.durationMin} मि.)`);
    }
    if (isLeastWalk && !isBest) {
      tagsEn.push(`Least walking (${o.walkMeters} m)`);
      tagsMr.push(`कमी चालणे (${o.walkMeters} मी.)`);
      tagsHi.push(`कम पैदल (${o.walkMeters} मी.)`);
    }

    const diffFare = o.fareInr !== null && minFare < 9999 ? o.fareInr - minFare : 0;
    const diffTime = o.durationMin !== null && minTime < 9999 ? o.durationMin - minTime : 0;
    const tradeEn =
      diffFare > 0
        ? ` Costs ₹${diffFare} more than cheapest option.`
        : diffTime > 0
          ? ` Takes ${diffTime} min longer than fastest option.`
          : "";
    const tradeMr =
      diffFare > 0
        ? ` सर्वात स्वस्त पर्यायापेक्षा ₹${diffFare} जास्त.`
        : diffTime > 0
          ? ` सर्वात जलद पर्यायापेक्षा ${diffTime} मि. जास्त.`
          : "";
    const tradeHi =
      diffFare > 0
        ? ` सबसे सस्ते विकल्प से ₹${diffFare} ज़्यादा।`
        : diffTime > 0
          ? ` सबसे तेज़ विकल्प से ${diffTime} मि. ज़्यादा।`
          : "";

    return {
      ...o,
      why: {
        mr: `${tagsMr.join(" · ")}. ${o.why.mr}${tradeMr}`,
        hi: `${tagsHi.join(" · ")}. ${o.why.hi}${tradeHi}`,
        en: `${tagsEn.join(" · ")}. ${o.why.en}${tradeEn}`,
      },
    };
  });
}
