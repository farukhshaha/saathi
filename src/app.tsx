import { lazy, Suspense } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
import { DEST_BY_ID, SAMPLE_BARRIERS, STOPS, matchDestinationByQuery } from "./data";
import { findAndRankRoutes } from "./engine/routeFinder";
import { replanAfterMissedBus } from "./engine/replanner";
import { haversineMeters } from "./lib/geo";
import { findNearestStop } from "./lib/routing";
import { pickLoc, t } from "./i18n";
import {
  fetchApiStatus,
  fetchBarrierReports,
  locateUser,
  patchShareLink,
  submitBarrierReport,
  submitTripFeedback,
  understandRequest,
  type LocateResponse,
} from "./lib/api";
import { buildIntercityJourneyOptions, matchIntercityTarget } from "./lib/intercity";
import {
  deleteSavedTrip,
  listQueuedReports,
  listSavedTrips,
  loadPrefs,
  queueBarrierReport,
  removeQueuedReport,
  savePrefs,
  saveTripOffline,
} from "./lib/offlineDb";
import { stopSpeaking } from "./lib/speech";
import type {
  BarrierReport,
  Destination,
  JourneyOption,
  Lang,
  SavedTrip,
  ToolTraceEntry,
  UserPrefs,
} from "./types/transit";
import { BackBar, BottomNav, type TabId } from "./components/Chrome";
import { AskScreen } from "./screens/AskScreen";
import { ConfirmScreen } from "./screens/ConfirmScreen";
import { ChooseScreen } from "./screens/ChooseScreen";
import { GoScreen } from "./screens/GoScreen";
import { DriverCardScreen } from "./screens/DriverCardScreen";
import { ArrivedScreen } from "./screens/ArrivedScreen";
import { GroupScreen } from "./screens/GroupScreen";
import { MoreScreen, SavedScreen } from "./screens/SavedFamilyMore";

const CameraScreen = lazy(() => import("./screens/CameraScreen"));

type Screen =
  | "ask"
  | "confirm"
  | "choose"
  | "go"
  | "camera"
  | "driver"
  | "arrived"
  | "saved"
  | "family"
  | "more"
  | "shareView";

export function App() {
  const [prefs, setPrefs] = useState<UserPrefs>(() => loadPrefs());
  const [screen, setScreen] = useState<Screen>("ask");
  const [history, setHistory] = useState<Screen[]>([]);
  const [online, setOnline] = useState<boolean>(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [geminiActive, setGeminiActive] = useState<boolean | null>(null);
  const [updateReady, setUpdateReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [userLocation, setUserLocation] = useState<LocateResponse | null>(null);
  const [useLiveGps, setUseLiveGps] = useState(true);
  const [gpsStatus, setGpsStatus] = useState<"checking" | "live" | "manual" | "denied">("checking");
  const [gpsAccuracyM, setGpsAccuracyM] = useState<number | null>(null);
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsUpdatedAt, setGpsUpdatedAt] = useState<number | null>(null);
  const [rerouteBanner, setRerouteBanner] = useState<string | null>(null);
  const lastCoordsRef = useRef<{ lat: number; lng: number; accuracy: number } | null>(null);
  const useLiveGpsRef = useRef(true);
  const screenRef = useRef<Screen>("ask");
  const destRef = useRef<Destination | null>(null);
  const activeOptRef = useRef<JourneyOption | null>(null);
  const prefsRef = useRef<UserPrefs>(prefs);
  const barriersRef = useRef<BarrierReport[]>(SAMPLE_BARRIERS);

  const [destination, setDestination] = useState<Destination | null>(DEST_BY_ID["dest-ghati"] ?? null);
  const [transcript, setTranscript] = useState<string | null>(null);
  const [options, setOptions] = useState<JourneyOption[]>([]);
  const [aiExplanation, setAiExplanation] = useState<string | null>(null);
  const [toolTrace, setToolTrace] = useState<ToolTraceEntry[]>([]);
  const [activeOption, setActiveOption] = useState<JourneyOption | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [replanned, setReplanned] = useState(false);
  const [cameraMode, setCameraMode] = useState<"arrow" | "bus">("arrow");
  const [arrived, setArrived] = useState(false);

  const [barriers, setBarriers] = useState<BarrierReport[]>(SAMPLE_BARRIERS);
  const [pendingReports, setPendingReports] = useState<BarrierReport[]>([]);
  const [savedTrips, setSavedTrips] = useState<SavedTrip[]>([]);
  const [joinGroupCode, setJoinGroupCode] = useState<string | null>(null);
  const [activeShareToken, setActiveShareToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem("saathi-share-token");
    } catch {
      return null;
    }
  });
  const [sharedData, setSharedData] = useState<{
    routeSummary: string;
    destinationName: string;
    currentStep: string;
    arrived: boolean;
    updatedAt: string;
  } | null>(null);

  // Sync theme attributes
  useEffect(() => {
    document.documentElement.dataset.textSize = prefs.textSize;
    document.documentElement.dataset.contrast = prefs.highContrast ? "high" : "normal";
    document.documentElement.lang = prefs.lang;
    savePrefs(prefs);
  }, [prefs]);

  // Keep refs synced for 15-second live GPS tracking + instant auto-rerouting
  useEffect(() => {
    useLiveGpsRef.current = useLiveGps;
    screenRef.current = screen;
    destRef.current = destination;
    activeOptRef.current = activeOption;
    prefsRef.current = prefs;
    barriersRef.current = barriers;
  }, [useLiveGps, screen, destination, activeOption, prefs, barriers]);

  // Process a GPS fix with accuracy gating so coarse Wi-Fi/IP fixes never overwrite sharp GPS!
  const applyGpsFix = async (lat: number, lng: number, accuracy: number) => {
    if (!useLiveGpsRef.current) return;
    const prev = lastCoordsRef.current;
    // Reject noticeably worse coarse jumps (> 250m) if we already have a sharp fix (< 80m)
    if (prev && prev.accuracy < 80 && accuracy > 250) {
      return;
    }
    const movedM = prev ? Math.round(haversineMeters(prev.lat, prev.lng, lat, lng)) : 9999;
    const accuracyImproved = !prev || accuracy < prev.accuracy * 0.7;
    lastCoordsRef.current = { lat, lng, accuracy };
    setGpsCoords({ lat, lng });
    setGpsAccuracyM(Math.round(accuracy));
    setGpsStatus("live");
    setGpsUpdatedAt(Date.now());

    const nearest = findNearestStop(lat, lng, STOPS);
    const prevOrigin = prefsRef.current.originStopId;
    if (nearest && nearest.stop.id !== prevOrigin) {
      setPrefs((p) => ({ ...p, originStopId: nearest.stop.id }));
    }

    // Reverse-geocode on first fix, sharper accuracy lock, or after moving >= 80m
    if (!prev || accuracyImproved || movedM >= 80) {
      try {
        const loc = await locateUser({ lat, lng, lang: prefsRef.current.lang });
        if (loc.ok && useLiveGpsRef.current) {
          setUserLocation(loc);
        }
      } catch {
        // keep local GPS coordinates even when offline
      }
    }

    // Auto-reroute on Choose screen only — on Go screen, STAY locked on the current step until user arrives!
    if (prev && movedM >= 100 && nearest) {
      const curScreen = screenRef.current;
      const curDest = destRef.current;
      if (curScreen === "choose" && curDest) {
        const isIntercity = curDest.id.startsWith("city-");
        if (isIntercity) {
          const city = matchIntercityTarget(curDest.id.replace(/^city-/, ""));
          if (city) {
            const updated = buildIntercityJourneyOptions({
              city,
              placeLabel: userLocation?.placeLabel ?? "your new location",
              originStopId: nearest.stop.id,
              userLat: lat,
              userLng: lng,
            });
                setOptions(updated);
                setRerouteBanner(`Rerouted from your new location (${movedM} m moved)`);
                setTimeout(() => setRerouteBanner(null), 5000);
              }
            } else {
              const reranked = findAndRankRoutes({
                originStopId: nearest.stop.id,
                destinationStopId: curDest.nearestStopId,
                profile: prefsRef.current.profile,
                maxWalkMeters: prefsRef.current.maxWalkMeters,
                barriers: barriersRef.current,
              });
              setOptions(reranked);
              setRerouteBanner(`Rerouted from ${nearest.stop.name.en} (${movedM} m moved)`);
              setTimeout(() => setRerouteBanner(null), 5000);
            }
      }
    }
  };

  // Fresh high-accuracy GPS poll (maximumAge: 0 refuses stale cached browser fixes!)
  const refreshLiveGps = () => {
    if (!useLiveGpsRef.current || typeof navigator === "undefined" || !("geolocation" in navigator)) {
      return;
    }
    if (document.visibilityState === "hidden") return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void applyGpsFix(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      },
      () => {
        if (useLiveGpsRef.current && !lastCoordsRef.current) setGpsStatus("denied");
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
    );
  };

  useEffect(() => {
    if (!useLiveGps) {
      setGpsStatus("manual");
      return;
    }
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGpsStatus("denied");
      return;
    }
    setGpsStatus("checking");
    // Continuous watchPosition locks onto real GPS satellites instead of 1 coarse Wi-Fi guess!
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        void applyGpsFix(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      },
      () => {
        if (useLiveGpsRef.current && !lastCoordsRef.current) setGpsStatus("denied");
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
    );
    const timer = setInterval(() => {
      refreshLiveGps();
    }, 15_000);
    const onVis = () => {
      if (document.visibilityState === "visible") refreshLiveGps();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      navigator.geolocation.clearWatch(watchId);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [useLiveGps]);

  // Initial load: offline DB, remote reports, optional ?share= token, SW update listener
  useEffect(() => {
    listSavedTrips().then(setSavedTrips).catch(() => {});
    listQueuedReports().then(setPendingReports).catch(() => {});
    fetchBarrierReports().then((r) => {
      if (r.length > 0) setBarriers(r);
    });
    fetchApiStatus().then((st) => {
      if (st) setGeminiActive(st.geminiConfigured);
    });

    const params = new URLSearchParams(window.location.search);
    // Support indoor QR code deep links: ?stop=stop-ghati or ?dest=dest-ghati
    const qrStop = params.get("stop");
    if (qrStop) updatePrefs({ originStopId: qrStop });
    const qrDest = params.get("dest");
    if (qrDest && DEST_BY_ID[qrDest]) {
      setDestination(DEST_BY_ID[qrDest]!);
      setScreen("confirm");
    }
    const groupCodeParam = params.get("group");
    if (groupCodeParam) {
      setJoinGroupCode(groupCodeParam.toUpperCase());
      setScreen("family");
    }

    const shareToken = params.get("share");
    if (shareToken) {
      fetch(`/api/share?token=${encodeURIComponent(shareToken)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data) {
            setSharedData(data);
            setScreen("shareView");
          }
        })
        .catch(() => {});
    }

    const flushOutbox = async () => {
      const queued = await listQueuedReports();
      for (const rep of queued) {
        try {
          await submitBarrierReport(rep);
          await removeQueuedReport(rep.id);
        } catch {
          break;
        }
      }
      setPendingReports(await listQueuedReports());
    };

    const onOnline = () => {
      setOnline(true);
      flushOutbox();
    };
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    const onSwMsg = (ev: MessageEvent) => {
      if (ev.data?.type === "SAATHI_UPDATE_READY") setUpdateReady(true);
    };
    navigator.serviceWorker?.addEventListener("message", onSwMsg);

    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      navigator.serviceWorker?.removeEventListener("message", onSwMsg);
    };
  }, []);

  const go = (next: Screen) => {
    if (next === screen) return;
    setHistory((h) => [...h, screen]);
    setScreen(next);
  };

  const goBack = () => {
    stopSpeaking();
    const prev = history[history.length - 1];
    if (!prev) {
      setScreen("ask");
      return;
    }
    setHistory((h) => h.slice(0, -1));
    setScreen(prev);
  };

  const updatePrefs = (patch: Partial<UserPrefs>) =>
    setPrefs((p) => ({ ...p, ...patch }));

  const computeLocalRoutes = (dest: Destination) => {
    const ranked = findAndRankRoutes({
      originStopId: prefs.originStopId,
      destinationStopId: dest.nearestStopId,
      profile: prefs.profile,
      maxWalkMeters: prefs.maxWalkMeters,
      barriers,
    });
    setOptions(ranked);
    return ranked;
  };

  const handleQuickDestination = (dest: Destination) => {
    setDestination(dest);
    setTranscript(null);
    setAiExplanation(null);
    setToolTrace([]);
    go("confirm");
  };

  const handleSubmitQuery = async (args: {
    text?: string;
    audioBase64?: string;
    audioMimeType?: string;
  }) => {
    setBusy(true);
    setAskError(null);
    setAiExplanation(null);
    setToolTrace([]);
    try {
      if (!online && args.text) {
        const local = matchDestinationByQuery(args.text);
        if (local) {
          handleQuickDestination(local);
          return;
        }
        const city = matchIntercityTarget(args.text);
        if (city) {
          const fakeDest: Destination = {
            id: city.id,
            name: city.name,
            nearestStopId: city.recommendedHub,
            keywords: city.keywords,
            provenance: "estimated",
            source: "Intercity hub guidance",
            updatedAt: "2026-12-30",
          };
          setDestination(fakeDest);
          setOptions(
            buildIntercityJourneyOptions({
              city,
              placeLabel: userLocation?.placeLabel ?? "your current location",
              originStopId: prefs.originStopId,
              userLat: userLocation?.lat ?? null,
              userLng: userLocation?.lng ?? null,
            })
          );
          go("confirm");
          return;
        }
        setAskError(
          prefs.lang === "mr"
            ? "ऑफलाइन असताना हे ठिकाण सापडले नाही. खालील बटणांमधून निवडा."
            : prefs.lang === "hi"
              ? "ऑफ़लाइन में यह जगह नहीं मिली। नीचे दिए गए बटन चुनें।"
              : "Destination not found offline. Please tap one of the places below."
        );
        return;
      }
      const res = await understandRequest({
        ...args,
        originStopId: prefs.originStopId,
        detectedPlace: userLocation?.placeLabel,
        userLat: userLocation?.lat,
        userLng: userLocation?.lng,
        profile: prefs.profile,
        lang: prefs.lang,
      });
      setTranscript(res.transcript);
      setToolTrace(res.toolTrace ?? []);
      setAiExplanation(res.explanation);
      if (res.profile) updatePrefs({ profile: res.profile });

      const matched =
        (res.destinationId && DEST_BY_ID[res.destinationId]) ||
        (res.destinationId && res.destinationName
          ? ({
              id: res.destinationId,
              name: res.destinationName,
              nearestStopId: res.options?.[0]?.destinationStopId ?? "stop-cbs",
              keywords: [],
              provenance: "estimated",
              source: res.destinationId.startsWith("city-")
                ? "Intercity hub guidance"
                : "OpenStreetMap place search",
              updatedAt: "2026-12-30",
            } satisfies Destination)
          : null) ||
        (args.text ? matchDestinationByQuery(args.text) : null) ||
        null;

      if (!matched) {
        setAskError(
          res.explanation ||
            (prefs.lang === "mr"
              ? "माफ करा, ठिकाण स्पष्ट ऐकू आले नाही. पुन्हा बोला किंवा खालील बटनांवर दाबा."
              : prefs.lang === "hi"
                ? "माफ़ कीजिए, जगह साफ़ समझ नहीं आई। फिर से बोलें या नीचे बटन दबाएँ।"
                : "Sorry, could not match a destination clearly. Please try again or tap a place below.")
        );
        return;
      }

      setDestination(matched);
      if (res.options && res.options.length > 0) setOptions(res.options);
      else computeLocalRoutes(matched);
      go("confirm");
    } catch {
      const local = args.text ? matchDestinationByQuery(args.text) : null;
      if (local) {
        setDestination(local);
        setTranscript(args.text ?? null);
        computeLocalRoutes(local);
        go("confirm");
        return;
      }
      setAskError(
        prefs.lang === "mr"
          ? "सर्व्हरशी संपर्क होऊ शकला नाही. कृपया पुन्हा प्रयत्न करा किंवा खालील ठिकाण निवडा."
          : prefs.lang === "hi"
            ? "सर्वर से संपर्क नहीं हो पाया। कृपया फिर से कोशिश करें या नीचे जगह चुनें।"
            : "Could not reach the voice API right now. Please try again or tap a place below."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = () => {
    if (!destination) return;
    if (options.length === 0) computeLocalRoutes(destination);
    go("choose");
  };

  const handleSelectOption = (opt: JourneyOption) => {
    setActiveOption(opt);
    setStepIndex(0);
    setReplanned(false);
    setArrived(false);
    go("go");
  };

  const handleMissedBus = () => {
    if (!activeOption) return;
    const alt = replanAfterMissedBus(activeOption, prefs.profile, barriers);
    if (alt) {
      setActiveOption(alt);
      setStepIndex(0);
      setReplanned(true);
    }
  };

  const handleSaveTrip = async (opt: JourneyOption) => {
    if (!destination) return;
    const trip: SavedTrip = {
      id: `${destination.id}-${opt.id}`,
      originStopId: opt.originStopId,
      destinationId: destination.id,
      destinationName: destination.name,
      profile: prefs.profile,
      option: opt,
      savedAt: new Date().toISOString(),
    };
    await saveTripOffline(trip);
    setSavedTrips(await listSavedTrips());
  };

  const handleDeleteTrip = async (id: string) => {
    await deleteSavedTrip(id);
    setSavedTrips(await listSavedTrips());
  };

  const handleSubmitBarrier = async (report: BarrierReport): Promise<"online" | "offline"> => {
    setBarriers((prev) => [report, ...prev]);
    try {
      await submitBarrierReport(report);
      return "online";
    } catch {
      await queueBarrierReport(report);
      setPendingReports(await listQueuedReports());
      return "offline";
    }
  };

  const activeTab: TabId =
    screen === "saved"
      ? "saved"
      : screen === "family"
        ? "family"
        : screen === "more"
          ? "more"
          : "ask";

  const onTabSelect = (tab: TabId) => {
    stopSpeaking();
    setHistory([]);
    setScreen(tab);
  };

  const hideBottomNav = screen === "camera" || screen === "driver" || screen === "go";

  const titles: Record<Screen, string> = {
    ask: t(prefs.lang, "appName"),
    confirm: t(prefs.lang, "confirmTitle"),
    choose: t(prefs.lang, "chooseTitle"),
    go: t(prefs.lang, "goTitle"),
    camera: t(prefs.lang, "cameraTitle"),
    driver: t(prefs.lang, "driverTitle"),
    arrived: t(prefs.lang, "arrivedTitle"),
    saved: t(prefs.lang, "savedTitle"),
    family: t(prefs.lang, "familyTitle"),
    more: t(prefs.lang, "moreTitle"),
    shareView: t(prefs.lang, "familyTitle"),
  };

  const destLabel = destination ? pickLoc(destination.name, prefs.lang) : "Ghati Hospital";

  return (
    <>
      <BackBar
        title={titles[screen]}
        lang={prefs.lang}
        canGoBack={screen !== "ask" && screen !== "saved" && screen !== "family" && screen !== "more"}
        voiceEnabled={prefs.voiceEnabled}
        onBack={goBack}
        onToggleVoice={() => {
          if (prefs.voiceEnabled) stopSpeaking();
          updatePrefs({ voiceEnabled: !prefs.voiceEnabled });
        }}
      />

      {rerouteBanner && (
        <div class="update-toast" style={{ background: "var(--accent)" }} role="status">
          <span>{rerouteBanner}</span>
        </div>
      )}

      {updateReady && (
        <div class="update-toast" role="status">
          <span>{t(prefs.lang, "updateReady")}</span>
          <button
            type="button"
            class="btn btn-accent"
            style={{ minHeight: "40px", padding: "6px 12px" }}
            onClick={() => window.location.reload()}
          >
            {t(prefs.lang, "refresh")}
          </button>
        </div>
      )}

      {screen === "ask" && (
        <AskScreen
          prefs={prefs}
          online={online}
          geminiActive={geminiActive}
          busy={busy}
          askError={askError}
          userLocation={userLocation}
          useLiveGps={useLiveGps}
          gpsStatus={gpsStatus}
          gpsAccuracyM={gpsAccuracyM}
          gpsCoords={gpsCoords}
          gpsUpdatedAt={gpsUpdatedAt}
          onLockExactGps={() => {
            lastCoordsRef.current = null;
            setGpsStatus("checking");
            setUseLiveGps(true);
            refreshLiveGps();
          }}
          onUseLiveGps={() => {
            setUseLiveGps(true);
            void refreshLiveGps();
          }}
          onManualOrigin={(originStopId) => {
            setUseLiveGps(false);
            setGpsStatus("manual");
            updatePrefs({ originStopId });
          }}
          onSetLang={(lang: Lang) => updatePrefs({ lang })}
          onQuickDestination={handleQuickDestination}
          onSubmitQuery={handleSubmitQuery}
          onRunAajiDemo={() => {
            updatePrefs({ profile: "senior", originStopId: "stop-cbs" });
            const ghati = DEST_BY_ID["dest-ghati"]!;
            setDestination(ghati);
            setTranscript(
              prefs.lang === "mr"
                ? "आजीला गुडघेदुखी आहे, घाटी रुग्णालयात जायचे आहे."
                : prefs.lang === "hi"
                  ? "आजी को घुटने में दर्द है, घाटी अस्पताल जाना है।"
                  : "Aaji has knee pain and needs to reach Ghati Hospital."
            );
            const ranked = findAndRankRoutes({
              originStopId: "stop-cbs",
              destinationStopId: ghati.nearestStopId,
              profile: "senior",
              barriers,
            });
            setOptions(ranked);
            setToolTrace([
              {
                tool: "find_routes",
                args: { originStopId: "stop-cbs", destinationStopId: "stop-ghati", profile: "senior" },
                resultSummary: `Demo flow: ${ranked.length} ranked options ready.`,
                timestamp: new Date().toISOString(),
              },
            ]);
            go("confirm");
          }}
          onOpenFamily={() => onTabSelect("family")}
        />
      )}

      {screen === "confirm" && destination && (
        <ConfirmScreen
          destination={destination}
          profile={prefs.profile}
          transcript={transcript}
          lang={prefs.lang}
          onConfirm={handleConfirm}
          onReject={() => setScreen("ask")}
        />
      )}

      {screen === "choose" && destination && (
        <ChooseScreen
          destination={destination}
          options={options}
          aiExplanation={aiExplanation}
          toolTrace={toolTrace}
          lang={prefs.lang}
          onSelect={handleSelectOption}
          onSaveTrip={handleSaveTrip}
        />
      )}

      {screen === "go" && activeOption && (
        <GoScreen
          option={activeOption}
          stepIndex={stepIndex}
          userCoords={gpsCoords}
          lang={prefs.lang}
          voiceEnabled={prefs.voiceEnabled}
          preferredVoice={prefs.preferredVoice}
          replanned={replanned}
          onStepChange={(idx) => {
            setStepIndex(idx);
            const s = activeOption.steps[idx];
            if (activeShareToken && s) {
              void patchShareLink({
                token: activeShareToken,
                currentStep: pickLoc(s.instruction, prefs.lang),
                arrived: false,
              });
            }
          }}
          onOpenCamera={(mode) => {
            setCameraMode(mode);
            go("camera");
          }}
          onOpenDriverCard={() => go("driver")}
          onMissedBus={handleMissedBus}
          onArrived={() => {
            setArrived(true);
            if (activeShareToken) {
              void patchShareLink({
                token: activeShareToken,
                currentStep: "Arrived safely",
                arrived: true,
              });
            }
            go("arrived");
          }}
        />
      )}

      {screen === "camera" && (
        <Suspense fallback={<main class="screen">Loading camera…</main>}>
          <CameraScreen
            initialMode={cameraMode}
            expectedRouteNumber={activeOption?.routeNumber ?? "SC-2"}
            destinationName={destLabel}
            originStopId={activeOption?.originStopId}
            destinationStopId={activeOption?.destinationStopId}
            lang={prefs.lang}
            voiceEnabled={prefs.voiceEnabled}
            preferredVoice={prefs.preferredVoice}
          />
        </Suspense>
      )}

      {screen === "driver" && (
        <DriverCardScreen
          routeNumber={activeOption?.routeNumber ?? "AUTO"}
          destinationMarathi={destination?.name.mr ?? "घाटी रुग्णालय"}
          destinationEnglish={destination?.name.en ?? "Ghati Hospital"}
          lang={prefs.lang}
          preferredVoice={prefs.preferredVoice}
          onBack={goBack}
        />
      )}

      {screen === "arrived" && (
        <ArrivedScreen
          stopId={activeOption?.destinationStopId ?? "stop-ghati"}
          destinationName={destLabel}
          lang={prefs.lang}
          onSubmitRating={(rating) => {
            const id =
              typeof crypto !== "undefined" && "randomUUID" in crypto
                ? crypto.randomUUID()
                : `fb-${Date.now()}`;
            void submitTripFeedback({
              id,
              stopId: activeOption?.destinationStopId ?? "stop-ghati",
              rating,
              profile: prefs.profile,
            });
          }}
          onSubmitBarrier={handleSubmitBarrier}
          onTellFamily={() => go("family")}
          onDone={() => onTabSelect("ask")}
        />
      )}

      {screen === "saved" && (
        <SavedScreen
          trips={savedTrips}
          lang={prefs.lang}
          onOpenTrip={(trip) => {
            setDestination(DEST_BY_ID[trip.destinationId] ?? destination);
            handleSelectOption(trip.option);
          }}
          onDeleteTrip={handleDeleteTrip}
        />
      )}

      {screen === "family" && (
        <GroupScreen
          lang={prefs.lang}
          defaultDestinationName={destLabel}
          defaultDestinationStopId={destination?.nearestStopId}
          userCoords={gpsCoords}
          gpsAccuracyM={gpsAccuracyM}
          gpsStatus={gpsStatus}
          familyPhone={prefs.familyPhone}
          initialJoinCode={joinGroupCode}
          onRequestFreshGps={() => {
            setUseLiveGps(true);
            refreshLiveGps();
          }}
          onNavigateDestination={(name, lat, lng) => {
            const targetStop =
              lat !== null && lng !== null
                ? findNearestStop(lat, lng, STOPS)?.stop.id ?? prefs.originStopId
                : prefs.originStopId;
            const sharedDest: Destination = {
              id: "group-shared-dest",
              name: { mr: name, hi: name, en: name },
              nearestStopId: targetStop,
              keywords: [],
              provenance: "estimated",
              source: "Group shared destination",
              updatedAt: "2026-12-30",
            };
            setDestination(sharedDest);
            setToolTrace([]);
            setAiExplanation(null);
            computeLocalRoutes(sharedDest);
            go("choose");
          }}
          onUpdatePhone={(familyPhone) => updatePrefs({ familyPhone })}
        />
      )}

      {screen === "more" && (
        <MoreScreen
          prefs={prefs}
          pendingReports={pendingReports}
          onUpdatePrefs={updatePrefs}
        />
      )}

      {screen === "shareView" && sharedData && (
        <main class="screen">
          <div class="card card-highlight">
            <p class="section-label">Shared Live Status</p>
            <h2 class="heading-lg">{sharedData.destinationName}</h2>
            <p style={{ marginTop: "8px", fontWeight: 700 }}>{sharedData.routeSummary}</p>
            <p class="muted" style={{ marginTop: "6px" }}>{sharedData.currentStep}</p>
            <span class={`badge ${sharedData.arrived ? "badge-verified" : "badge-reported"}`} style={{ marginTop: "12px" }}>
              {sharedData.arrived ? "Arrived safely" : "In transit"}
            </span>
          </div>
        </main>
      )}

      {!hideBottomNav && <BottomNav activeTab={activeTab} lang={prefs.lang} onSelect={onTabSelect} />}
    </>
  );
}
