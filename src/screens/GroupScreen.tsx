import { lazy, Suspense } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
import { DESTINATIONS, STOP_BY_ID } from "../data";
import {
  createGroupApi,
  fetchGroupApi,
  joinGroupApi,
  leaveGroupApi,
  searchPlaceApi,
  updateGroupDestinationApi,
  updateGroupLocationApi,
  type GroupMemberClient,
  type GroupRoomClient,
} from "../lib/api";
import { haversineMeters } from "../lib/geo";
import { pickLoc } from "../i18n";
import type { Lang } from "../types/transit";
import { IconFamily, IconPhone } from "../components/Icons";

const GroupLiveMap = lazy(() => import("../components/GroupLiveMap"));

type EntryMode = "pick" | "create" | "join";

function formatAge(iso: string): string {
  const sec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (sec < 15) return "Live";
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  return `${Math.round(min / 60)}h ago`;
}

function formatDist(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${meters} m`;
}

function cleanCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
}

export function GroupScreen({
  lang,
  defaultDestinationName,
  defaultDestinationStopId,
  userCoords,
  gpsAccuracyM,
  gpsStatus,
  familyPhone,
  initialJoinCode,
  onRequestFreshGps,
  onNavigateDestination,
  onUpdatePhone,
}: {
  lang: Lang;
  defaultDestinationName: string;
  defaultDestinationStopId?: string;
  userCoords: { lat: number; lng: number } | null;
  gpsAccuracyM: number | null;
  gpsStatus: "checking" | "live" | "manual" | "denied";
  familyPhone: string;
  initialJoinCode?: string | null;
  onRequestFreshGps: () => void;
  onNavigateDestination: (name: string, lat: number | null, lng: number | null) => void;
  onUpdatePhone: (phone: string) => void;
}) {
  const [entryMode, setEntryMode] = useState<EntryMode>(initialJoinCode ? "join" : "pick");
  const [room, setRoom] = useState<GroupRoomClient | null>(null);
  const [myMemberId, setMyMemberId] = useState<string | null>(() => {
    try {
      return localStorage.getItem("saathi-group-member-id");
    } catch {
      return null;
    }
  });
  const [myName, setMyName] = useState(() => {
    try {
      return localStorage.getItem("saathi-group-name") ?? "";
    } catch {
      return "";
    }
  });
  const [role, setRole] = useState<"traveler" | "monitor">(() => {
    try {
      return localStorage.getItem("saathi-group-role") === "monitor" ? "monitor" : "traveler";
    } catch {
      return "traveler";
    }
  });
  const [monitorShareGps, setMonitorShareGps] = useState(false);
  const [tripName, setTripName] = useState("");
  const [joinCode, setJoinCode] = useState(initialJoinCode ? cleanCode(initialJoinCode) : "");
  const [consent, setConsent] = useState(true);
  const [selectedMember, setSelectedMember] = useState<GroupMemberClient | null>(null);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Shared Destination editor (available to ANY member in the group!)
  const [editingDest, setEditingDest] = useState(false);
  const [destQuery, setDestQuery] = useState("");
  const [destBusy, setDestBusy] = useState(false);
  const [destMsg, setDestMsg] = useState<string | null>(null);

  const userCoordsRef = useRef(userCoords);
  const lastPushRef = useRef<number>(0);
  const roomCodeRef = useRef<string | null>(null);
  const myMemberIdRef = useRef<string | null>(myMemberId);
  const myNameRef = useRef(myName);
  const roleRef = useRef(role);
  const monitorShareRef = useRef(monitorShareGps);

  useEffect(() => {
    userCoordsRef.current = userCoords;
    roomCodeRef.current = room?.code ?? null;
    myMemberIdRef.current = myMemberId;
    myNameRef.current = myName;
    roleRef.current = role;
    monitorShareRef.current = monitorShareGps;
  }, [userCoords, room?.code, myMemberId, myName, role, monitorShareGps]);

  // If user arrives via ?group=CODE invite link, pre-fill & open Join form
  useEffect(() => {
    if (initialJoinCode) {
      setJoinCode(cleanCode(initialJoinCode));
      setEntryMode("join");
    }
  }, [initialJoinCode]);

  // Trigger fresh high-accuracy GPS as soon as Group screen opens
  useEffect(() => {
    if (!userCoords) onRequestFreshGps();
  }, []);

  // Restore saved group room on mount (only if no explicit invite link)
  useEffect(() => {
    if (initialJoinCode) return;
    let savedCode = "";
    try {
      savedCode = localStorage.getItem("saathi-group-code") ?? "";
    } catch {
      savedCode = "";
    }
    if (savedCode) {
      fetchGroupApi(savedCode).then((r) => {
        if (r) setRoom(r);
      });
    }
  }, []);

  const syncOnce = async (forcePushGps = false) => {
    const code = roomCodeRef.current;
    if (!code) return;
    const coords = userCoordsRef.current;
    const memberId = myMemberIdRef.current;
    const shouldSendGps =
      Boolean(memberId && coords) &&
      (roleRef.current === "traveler" || monitorShareRef.current);

    if (shouldSendGps && (forcePushGps || Date.now() - lastPushRef.current > 2500)) {
      lastPushRef.current = Date.now();
      const updated = await updateGroupLocationApi({
        code,
        memberId: memberId!,
        memberName: myNameRef.current.trim() || (roleRef.current === "monitor" ? "Parent / Guardian" : "Traveler"),
        role: roleRef.current,
        lat: coords!.lat,
        lng: coords!.lng,
        accuracy: gpsAccuracyM,
      });
      if (updated) {
        setRoom(updated);
        return;
      }
    }
    const fresh = await fetchGroupApi(code);
    if (fresh) setRoom(fresh);
  };

  // Steady 5-second live polling (never resets on every GPS jitter!)
  useEffect(() => {
    if (!room?.code) return;
    void syncOnce(true);
    const id = setInterval(() => void syncOnce(false), 5_000);
    return () => clearInterval(id);
  }, [room?.code]);

  // Push GPS right away whenever coordinates arrive/change or monitor toggles live share
  useEffect(() => {
    if (!room?.code || !userCoords) return;
    if (role === "monitor" && !monitorShareGps) return;
    void syncOnce(false);
  }, [userCoords?.lat, userCoords?.lng, monitorShareGps]);

  const persistIdentity = (name: string, r: "traveler" | "monitor", code: string, memberId?: string) => {
    try {
      localStorage.setItem("saathi-group-name", name);
      localStorage.setItem("saathi-group-role", r);
      localStorage.setItem("saathi-group-code", code);
      if (memberId) localStorage.setItem("saathi-group-member-id", memberId);
    } catch {
      // ignore storage errors
    }
  };

  const handleCreate = async () => {
    if (!consent) {
      setErr("Please tick the consent box to start sharing inside this group.");
      return;
    }
    setBusy(true);
    setErr(null);
    const cleanName = myName.trim() || "Organizer";
    try {
      const destStop = defaultDestinationStopId ? STOP_BY_ID[defaultDestinationStopId] : undefined;
      const created = await createGroupApi({
        name: tripName.trim() || `${defaultDestinationName} Trip`,
        destinationName: defaultDestinationName,
        destinationLat: destStop?.lat ?? null,
        destinationLng: destStop?.lng ?? null,
        memberName: cleanName,
        role,
        lat: role === "traveler" || monitorShareGps ? userCoords?.lat ?? null : null,
        lng: role === "traveler" || monitorShareGps ? userCoords?.lng ?? null : null,
      });
      setMyName(cleanName);
      setRoom(created);
      if (created.memberId) setMyMemberId(created.memberId);
      persistIdentity(cleanName, role, created.code, created.memberId);
    } catch {
      setErr("Could not create group right now. Check your internet and retry.");
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async () => {
    const code = cleanCode(joinCode);
    if (code.length < 4) {
      setErr("Please enter the 6-character group code.");
      return;
    }
    if (!consent) {
      setErr("Please tick the consent box before joining.");
      return;
    }
    setBusy(true);
    setErr(null);
    const cleanName = myName.trim() || (role === "monitor" ? "Parent / Guardian" : "Friend");
    try {
      const joined = await joinGroupApi({
        code,
        memberName: cleanName,
        role,
        lat: role === "traveler" || monitorShareGps ? userCoords?.lat ?? null : null,
        lng: role === "traveler" || monitorShareGps ? userCoords?.lng ?? null : null,
      });
      setMyName(cleanName);
      setRoom(joined);
      if (joined.memberId) setMyMemberId(joined.memberId);
      persistIdentity(cleanName, role, joined.code, joined.memberId);
    } catch {
      setErr(`Group code "${code}" was not found or expired. Double-check the code or create a new group.`);
    } finally {
      setBusy(false);
    }
  };

  const applySharedDestination = async (name: string, lat: number | null, lng: number | null) => {
    if (!room) return;
    setDestBusy(true);
    setDestMsg(null);
    try {
      const updated = await updateGroupDestinationApi({
        code: room.code,
        destinationName: name,
        destinationLat: lat,
        destinationLng: lng,
        updatedBy: myName.trim() || "Group member",
      });
      setRoom(updated);
      setEditingDest(false);
      setDestQuery("");
      setDestMsg(`Destination updated for everyone: ${name}`);
      setTimeout(() => setDestMsg(null), 4000);
    } catch {
      setDestMsg("Could not update destination — check internet.");
    } finally {
      setDestBusy(false);
    }
  };

  const handleSearchAndSetDestination = async () => {
    const q = destQuery.trim();
    if (!q || !room) return;
    setDestBusy(true);
    setDestMsg(null);
    try {
      const res = await searchPlaceApi({
        query: q,
        userLat: userCoords?.lat ?? null,
        userLng: userCoords?.lng ?? null,
      });
      if (res.ok && res.place) {
        await applySharedDestination(res.place.name, res.place.lat, res.place.lng);
      } else {
        setDestMsg(`Could not find "${q}". Try a clearer name or tap a quick place below.`);
        setDestBusy(false);
      }
    } catch {
      setDestMsg("Search failed — check internet.");
      setDestBusy(false);
    }
  };

  const handleLeave = async () => {
    if (!room) return;
    if (myMemberId) await leaveGroupApi(room.code, myMemberId);
    try {
      localStorage.removeItem("saathi-group-code");
      localStorage.removeItem("saathi-group-member-id");
    } catch {
      // ignore
    }
    setRoom(null);
    setSelectedMember(null);
    setEntryMode("pick");
  };

  const inviteUrl = room ? `${window.location.origin}/?group=${room.code}` : "";

  const distToDest =
    room && userCoords && room.destinationLat !== null && room.destinationLng !== null
      ? Math.round(haversineMeters(userCoords.lat, userCoords.lng, room.destinationLat, room.destinationLng))
      : null;

  const distToSelected =
    selectedMember && userCoords && selectedMember.lat !== null && selectedMember.lng !== null
      ? Math.round(haversineMeters(userCoords.lat, userCoords.lng, selectedMember.lat, selectedMember.lng))
      : null;

  return (
    <main class="screen">
      <h2 class="heading-lg">
        {lang === "mr"
          ? "ग्रुप प्रवास व कुटुंब देखरेख"
          : lang === "hi"
            ? "ग्रुप यात्रा व परिवार निगरानी"
            : "Group Travel & Family"}
      </h2>

      {/* ACTIVE GROUP ROOM — 1 Single Live Map for Everyone */}
      {room ? (
        <>
          {/* Compact Group Header + Share */}
          <section class="card" style={{ padding: "12px 14px" }}>
            <div class="row-between">
              <div>
                <div class="section-label">Group Code</div>
                <div style={{ fontSize: "1.45rem", fontWeight: 900, letterSpacing: "0.08em" }} class="tabular">
                  {room.code}
                </div>
                <div class="muted" style={{ fontSize: "0.82rem" }}>
                  {room.name} · {room.travelerCount} traveling
                  {room.monitoringCount > 0 ? ` · ${room.monitoringCount} monitoring` : ""}
                </div>
              </div>
              <button
                type="button"
                class="pill-btn"
                style={{ minHeight: "44px", padding: "6px 14px" }}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(inviteUrl);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  } catch {
                    // ignore
                  }
                }}
              >
                {copied ? "Copied!" : "Copy Link"}
              </button>
            </div>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(
                `Join my Saathi group trip (${room.code}) to ${room.destinationName}: ${inviteUrl}`
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn-accent btn-block"
              style={{ marginTop: "10px", minHeight: "46px" }}
            >
              Share Invite on WhatsApp ↗
            </a>
          </section>

          {/* Calm Monitoring Banner */}
          {room.monitoringCount > 0 && (
            <div
              class="status-banner"
              style={{ background: "#f3e8ff", borderColor: "#7c3aed", color: "#5b21b6" }}
              role="status"
            >
              <IconFamily size={20} />
              <span>
                <strong>
                  {room.monitoringCount === 1
                    ? "1 member is monitoring"
                    : `${room.monitoringCount} members monitoring`}
                </strong>
                {room.monitorNames.length > 0 ? ` (${room.monitorNames.join(", ")})` : ""}
              </span>
            </div>
          )}

          {/* Shared Destination Card — ANY member can set/change it for EVERYONE */}
          <section class="card card-highlight" style={{ padding: "12px 14px" }}>
            <div class="row-between" style={{ gap: "8px", alignItems: "flex-start" }}>
              <div>
                <div class="section-label">Shared Destination (Everyone)</div>
                <strong style={{ fontSize: "1.1rem" }}>{room.destinationName}</strong>
                <div class="muted" style={{ fontSize: "0.8rem", marginTop: "2px" }}>
                  {room.destinationUpdatedBy ? `Set by ${room.destinationUpdatedBy}` : "Shared with group"}
                  {distToDest !== null
                    ? ` · ${formatDist(distToDest)} (~${Math.max(1, Math.round(distToDest / 75))} min walk · Auto est. ₹${Math.max(
                        10,
                        Math.round(((distToDest * 1.25) / 1000) * 10)
                      )})`
                    : ""}
                </div>
              </div>
              <button
                type="button"
                class="pill-btn"
                style={{ minHeight: "40px", padding: "4px 12px", whiteSpace: "nowrap" }}
                onClick={() => setEditingDest((v) => !v)}
              >
                {editingDest ? "Close" : "Change"}
              </button>
            </div>

            {editingDest && (
              <div style={{ marginTop: "10px", display: "flex", flexDirection: "column", gap: "8px" }}>
                <div style={{ display: "flex", gap: "8px" }}>
                  <input
                    class="input"
                    style={{ flex: 1 }}
                    placeholder="Search any place, shop, hospital…"
                    value={destQuery}
                    onInput={(e) => setDestQuery((e.target as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleSearchAndSetDestination();
                    }}
                  />
                  <button
                    type="button"
                    class="btn btn-primary"
                    style={{ minHeight: "48px", padding: "0 16px" }}
                    disabled={destBusy}
                    onClick={() => void handleSearchAndSetDestination()}
                  >
                    {destBusy ? "…" : "Set"}
                  </button>
                </div>
                <div class="wrap-row">
                  {DESTINATIONS.filter((d) => !d.shortcut || d.shortcut === "hospital")
                    .slice(0, 6)
                    .map((d) => {
                      const st = STOP_BY_ID[d.nearestStopId];
                      return (
                        <button
                          key={d.id}
                          type="button"
                          class="pill-btn"
                          style={{ fontSize: "0.78rem", minHeight: "36px" }}
                          disabled={destBusy}
                          onClick={() =>
                            void applySharedDestination(
                              pickLoc(d.name, lang),
                              st?.lat ?? null,
                              st?.lng ?? null
                            )
                          }
                        >
                          {pickLoc(d.name, lang)}
                        </button>
                      );
                    })}
                </div>
              </div>
            )}

            {destMsg && (
              <div class="muted" style={{ fontSize: "0.82rem", fontWeight: 700, marginTop: "8px" }}>
                {destMsg}
              </div>
            )}

            {room.destinationLat !== null && room.destinationLng !== null && (
              <div class="grid-2" style={{ marginTop: "10px" }}>
                <button
                  type="button"
                  class="btn btn-primary"
                  style={{ minHeight: "44px", fontSize: "0.88rem" }}
                  onClick={() =>
                    onNavigateDestination(room.destinationName, room.destinationLat, room.destinationLng)
                  }
                >
                  Open Route in Saathi
                </button>
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${room.destinationLat},${room.destinationLng}&travelmode=driving`}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="btn"
                  style={{ minHeight: "44px", fontSize: "0.88rem" }}
                >
                  Google Maps ↗
                </a>
              </div>
            )}
          </section>

          {/* GPS Status Strip */}
          <div class="row-between" style={{ padding: "0 4px", fontSize: "0.82rem" }}>
            <span class="muted">
              {role === "monitor" && !monitorShareGps
                ? "Monitor view (your GPS hidden)"
                : userCoords
                  ? `Your GPS: Live${gpsAccuracyM ? ` (±${gpsAccuracyM} m)` : ""}`
                  : gpsStatus === "denied"
                    ? "GPS blocked — allow location to appear on map"
                    : "Getting your GPS…"}
            </span>
            {role === "monitor" ? (
              <label style={{ display: "flex", alignItems: "center", gap: "6px", cursor: "pointer", fontWeight: 700 }}>
                <input
                  type="checkbox"
                  checked={monitorShareGps}
                  onChange={(e) => setMonitorShareGps((e.target as HTMLInputElement).checked)}
                />
                Share my pin
              </label>
            ) : (
              !userCoords && (
                <button
                  type="button"
                  class="pill-btn"
                  style={{ minHeight: "34px", padding: "2px 10px", fontSize: "0.76rem" }}
                  onClick={onRequestFreshGps}
                >
                  Retry GPS
                </button>
              )
            )}
          </div>

          {/* 1 SINGLE LIVE MAP FOR EVERYONE */}
          <Suspense fallback={<div class="card">Loading group map…</div>}>
            <GroupLiveMap
              room={room}
              myMemberId={myMemberId}
              myCoords={role === "monitor" && !monitorShareGps ? null : userCoords}
              selectedMemberId={selectedMember?.id ?? null}
              onSelectMember={(m) => setSelectedMember(m)}
            />
          </Suspense>

          {/* Map Legend */}
          <div class="wrap-row" style={{ justifyContent: "center", fontSize: "0.75rem", color: "var(--muted)" }}>
            <span>🔵 You</span>
            <span>🟢 Travelers</span>
            <span>🟣 Monitor</span>
            <span>🔴 Destination</span>
            <span>━ Route to Destination</span>
            <span>┅ Route to Member</span>
          </div>

          {/* Selected Member Route Box */}
          {selectedMember && (
            <section class="card" style={{ padding: "12px 14px", borderColor: "#0284c7", borderWidth: "2px" }}>
              <div class="row-between">
                <strong>Route to {selectedMember.name}</strong>
                <span class="badge badge-reported tabular">
                  {distToSelected !== null ? formatDist(distToSelected) : "No GPS yet"}
                </span>
              </div>
              {distToSelected !== null && (
                <p class="muted" style={{ fontSize: "0.84rem", marginTop: "4px" }}>
                  Walk ~{Math.max(1, Math.round(distToSelected / 75))} min · Auto est. ₹
                  {Math.max(10, Math.round(((distToSelected * 1.25) / 1000) * 10))} (@ ₹10/km)
                </p>
              )}
              <div class="grid-2" style={{ marginTop: "8px" }}>
                {selectedMember.lat !== null && selectedMember.lng !== null && (
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&destination=${selectedMember.lat},${selectedMember.lng}&travelmode=walking`}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="btn btn-primary"
                    style={{ minHeight: "42px", fontSize: "0.86rem" }}
                  >
                    Directions ↗
                  </a>
                )}
                <button
                  type="button"
                  class="btn"
                  style={{ minHeight: "42px", fontSize: "0.86rem" }}
                  onClick={() => setSelectedMember(null)}
                >
                  Clear Line
                </button>
              </div>
            </section>
          )}

          {/* Member List — Tap anyone to see route directly to them */}
          <section class="card" style={{ padding: "12px 14px" }}>
            <p class="section-label" style={{ marginBottom: "8px" }}>
              Members ({room.members.length}) — tap to see route to them
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {room.members.map((m) => {
                const isMe = m.id === myMemberId;
                const d =
                  !isMe && userCoords && m.lat !== null && m.lng !== null
                    ? Math.round(haversineMeters(userCoords.lat, userCoords.lng, m.lat, m.lng))
                    : null;
                const dotColor = isMe ? "#0284c7" : m.role === "monitor" ? "#7c3aed" : "#15803d";
                return (
                  <button
                    key={m.id}
                    type="button"
                    class={`btn btn-block ${selectedMember?.id === m.id ? "btn-primary" : ""}`}
                    style={{ justifyContent: "space-between", minHeight: "52px", fontSize: "0.9rem" }}
                    onClick={() => {
                      if (!isMe) setSelectedMember(m);
                    }}
                  >
                    <span style={{ display: "flex", alignItems: "center", gap: "10px", textAlign: "left" }}>
                      <span
                        style={{
                          width: "12px",
                          height: "12px",
                          borderRadius: "999px",
                          background: dotColor,
                          flexShrink: 0,
                        }}
                      />
                      <span>
                        <strong>{m.name}</strong> {isMe ? "(You)" : ""}
                        <div class="muted" style={{ fontSize: "0.74rem", fontWeight: 500 }}>
                          {m.role === "monitor" ? "Monitoring" : "Traveling"} ·{" "}
                          {m.lat !== null && m.lng !== null ? formatAge(m.updatedAt) : "Waiting GPS"}
                        </div>
                      </span>
                    </span>
                    <span
                      class={`badge ${m.role === "monitor" ? "badge-sample" : "badge-verified"}`}
                      style={{ fontSize: "0.72rem" }}
                    >
                      {d !== null ? formatDist(d) : m.role === "monitor" ? "Monitor" : m.lat !== null ? "Live" : "No GPS"}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <button type="button" class="btn btn-danger btn-block" onClick={handleLeave}>
            Stop Sharing &amp; Leave Group
          </button>
        </>
      ) : entryMode === "pick" ? (
        /* STEP 1: Clean choice — Create or Join Group Travel */
        <>
          <button
            type="button"
            class="card card-highlight"
            style={{
              textAlign: "left",
              width: "100%",
              cursor: "pointer",
              display: "flex",
              flexDirection: "column",
              gap: "6px",
              padding: "20px 18px",
            }}
            onClick={() => {
              setErr(null);
              setEntryMode("create");
            }}
          >
            <strong style={{ fontSize: "1.2rem" }}>1. Create Group Travel →</strong>
            <span class="muted" style={{ fontSize: "0.9rem" }}>
              Start a shared trip map, set destination for everyone, and get a 6-letter code.
            </span>
          </button>

          <button
            type="button"
            class="card"
            style={{
              textAlign: "left",
              width: "100%",
              cursor: "pointer",
              display: "flex",
              flexDirection: "column",
              gap: "6px",
              padding: "20px 18px",
              borderColor: "var(--accent)",
              borderWidth: "2px",
            }}
            onClick={() => {
              setErr(null);
              setEntryMode("join");
            }}
          >
            <strong style={{ fontSize: "1.2rem" }}>2. Join Group Travel →</strong>
            <span class="muted" style={{ fontSize: "0.9rem" }}>
              Enter a group code shared by family or friends to see everyone on one live map.
            </span>
          </button>
        </>
      ) : (
        /* STEP 2: Focused Create OR Join Form */
        <section class="card" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div class="row-between">
            <strong style={{ fontSize: "1.1rem" }}>
              {entryMode === "create" ? "Create Group Travel" : "Join Group Travel"}
            </strong>
            <button
              type="button"
              class="pill-btn"
              style={{ minHeight: "36px", padding: "2px 12px" }}
              onClick={() => {
                setErr(null);
                setEntryMode("pick");
              }}
            >
              ← Change
            </button>
          </div>

          {entryMode === "join" && (
            <div>
              <label for="group-join-code" class="section-label" style={{ display: "block", marginBottom: "4px" }}>
                Group Code
              </label>
              <input
                id="group-join-code"
                class="input"
                style={{ fontSize: "1.3rem", fontWeight: 800, letterSpacing: "0.14em", textAlign: "center" }}
                placeholder="e.g. A3F9C2"
                value={joinCode}
                onInput={(e) => setJoinCode(cleanCode((e.target as HTMLInputElement).value))}
              />
            </div>
          )}

          <div>
            <label for="group-my-name" class="section-label" style={{ display: "block", marginBottom: "4px" }}>
              Your Name
            </label>
            <input
              id="group-my-name"
              class="input"
              placeholder="e.g. Farukh / Aaji / Papa"
              value={myName}
              onInput={(e) => setMyName((e.target as HTMLInputElement).value)}
            />
          </div>

          <div>
            <p class="section-label" style={{ marginBottom: "6px" }}>How are you joining?</p>
            <div class="grid-2">
              <button
                type="button"
                class={`btn ${role === "traveler" ? "btn-primary" : ""}`}
                onClick={() => setRole("traveler")}
              >
                Traveling Together
              </button>
              <button
                type="button"
                class={`btn ${role === "monitor" ? "btn-primary" : ""}`}
                onClick={() => setRole("monitor")}
              >
                Monitor (Parent)
              </button>
            </div>
          </div>

          {entryMode === "create" && (
            <div>
              <label for="group-trip-name" class="section-label" style={{ display: "block", marginBottom: "4px" }}>
                Trip Name (optional)
              </label>
              <input
                id="group-trip-name"
                class="input"
                placeholder={`e.g. ${defaultDestinationName} Trip`}
                value={tripName}
                onInput={(e) => setTripName((e.target as HTMLInputElement).value)}
              />
            </div>
          )}

          <label style={{ display: "flex", gap: "8px", alignItems: "flex-start", fontSize: "0.82rem", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent((e.target as HTMLInputElement).checked)}
              style={{ width: "20px", height: "20px", marginTop: "2px" }}
            />
            <span>
              Share live location only inside this temporary 24-hour group. You can stop anytime.
            </span>
          </label>

          {err && (
            <div class="status-banner status-safety" role="alert">
              {err}
            </div>
          )}

          {entryMode === "create" ? (
            <button
              type="button"
              class="btn btn-accent btn-block"
              style={{ minHeight: "54px" }}
              disabled={busy}
              onClick={handleCreate}
            >
              {busy ? "Creating…" : "Create Group & Open Live Map"}
            </button>
          ) : (
            <button
              type="button"
              class="btn btn-primary btn-block"
              style={{ minHeight: "54px" }}
              disabled={busy}
              onClick={handleJoin}
            >
              {busy ? "Joining…" : "Join Group & Open Live Map"}
            </button>
          )}
        </section>
      )}

      {/* Direct Family Emergency Call */}
      <section class="card">
        <label for="fam-phone-quick" class="section-label" style={{ display: "block", marginBottom: "6px" }}>
          Quick Family Phone (optional)
        </label>
        <input
          id="fam-phone-quick"
          class="input"
          type="tel"
          placeholder="e.g. 98XXXXXXXX"
          value={familyPhone}
          onInput={(e) => onUpdatePhone((e.target as HTMLInputElement).value)}
        />
        {familyPhone.trim() && (
          <a href={`tel:${familyPhone.trim()}`} class="btn btn-accent btn-block" style={{ marginTop: "10px" }}>
            <IconPhone size={20} />
            <span>Call Family</span>
          </a>
        )}
      </section>
    </main>
  );
}
