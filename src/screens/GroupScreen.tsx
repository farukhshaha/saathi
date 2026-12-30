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
import { formatAgeShort, formatDistance, formatDuration } from "../lib/format";
import { haversineMeters } from "../lib/geo";
import type { StreetRouteResult } from "../lib/routing";
import { pickLoc } from "../i18n";
import type { Lang } from "../types/transit";
import { IconPhone } from "../components/Icons";

const GroupLiveMap = lazy(() => import("../components/GroupLiveMap"));

type EntryMode = "pick" | "create" | "join";

function cleanCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
}

/**
 * Simple, calm, 100% in-app Group Travel screen:
 * - Step 1: Create Group or Join Group
 * - Active: slim header + Shared Destination (editable by anyone) + 1 live map + member chips
 * - Tapping any member draws turn-by-turn directions RIGHT INSIDE our own map (no Google Maps!)
 */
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
  const [joinCode, setJoinCode] = useState(initialJoinCode ? cleanCode(initialJoinCode) : "");
  const [selectedMember, setSelectedMember] = useState<GroupMemberClient | null>(null);
  const [memberRoute, setMemberRoute] = useState<StreetRouteResult | null>(null);
  const [destRoute, setDestRoute] = useState<StreetRouteResult | null>(null);
  const [showSteps, setShowSteps] = useState(false);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Shared Destination editor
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

  useEffect(() => {
    if (initialJoinCode) {
      setJoinCode(cleanCode(initialJoinCode));
      setEntryMode("join");
    }
  }, [initialJoinCode]);

  useEffect(() => {
    if (!userCoords) onRequestFreshGps();
  }, []);

  useEffect(() => {
    if (initialJoinCode) return;
    try {
      const savedCode = localStorage.getItem("saathi-group-code");
      if (savedCode) {
        fetchGroupApi(savedCode).then((r) => {
          if (r) setRoom(r);
        });
      }
    } catch {
      // ignore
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
        memberName: myNameRef.current.trim() || (roleRef.current === "monitor" ? "Parent" : "Traveler"),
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

  useEffect(() => {
    if (!room?.code) return;
    void syncOnce(true);
    const id = setInterval(() => void syncOnce(false), 5_000);
    return () => clearInterval(id);
  }, [room?.code]);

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
      // ignore
    }
  };

  const handleCreate = async () => {
    setBusy(true);
    setErr(null);
    const cleanName = myName.trim() || "Me";
    try {
      const destStop = defaultDestinationStopId ? STOP_BY_ID[defaultDestinationStopId] : undefined;
      const created = await createGroupApi({
        name: `${defaultDestinationName} Group`,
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
      setErr("Could not create group. Check internet.");
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async () => {
    const code = cleanCode(joinCode);
    if (code.length < 4) {
      setErr("Enter the 6-character code.");
      return;
    }
    setBusy(true);
    setErr(null);
    const cleanName = myName.trim() || (role === "monitor" ? "Parent" : "Friend");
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
      setErr(`Code "${code}" not found.`);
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
        updatedBy: myName.trim() || "Member",
      });
      setRoom(updated);
      setEditingDest(false);
      setDestQuery("");
      setDestMsg(`Updated for everyone`);
      setTimeout(() => setDestMsg(null), 2500);
    } catch {
      setDestMsg("Update failed.");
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
        setDestMsg(`Not found: "${q}"`);
        setDestBusy(false);
      }
    } catch {
      setDestMsg("Search failed.");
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
    setMemberRoute(null);
    setEntryMode("pick");
  };

  const inviteUrl = room ? `${window.location.origin}/?group=${room.code}` : "";

  const destSummaryText = (() => {
    if (destRoute) {
      return `${formatDistance(destRoute.distanceM)} · ${formatDuration(destRoute.durationSec / 60)}`;
    }
    if (room && userCoords && room.destinationLat !== null && room.destinationLng !== null) {
      const d = haversineMeters(userCoords.lat, userCoords.lng, room.destinationLat, room.destinationLng);
      return `${formatDistance(d)} · ${formatDuration(d / 400)}`;
    }
    return null;
  })();

  return (
    <main class="screen" style={{ gap: "10px" }}>
      {/* ACTIVE GROUP — Simple, clean, 100% in-app */}
      {room ? (
        <>
          {/* Slim Top Bar: Code · Copy · Share · Leave */}
          <section class="card" style={{ padding: "10px 12px" }}>
            <div class="row-between" style={{ gap: "8px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                <span class="tabular" style={{ fontSize: "1.3rem", fontWeight: 900, letterSpacing: "0.08em" }}>
                  {room.code}
                </span>
                {room.monitoringCount > 0 && (
                  <span
                    class="badge"
                    style={{ background: "#f3e8ff", color: "#5b21b6", borderColor: "#7c3aed", fontSize: "0.72rem" }}
                  >
                    {room.monitoringCount} monitoring
                  </span>
                )}
              </div>
              <div style={{ display: "flex", gap: "6px" }}>
                <button
                  type="button"
                  class="pill-btn"
                  style={{ minHeight: "36px", padding: "2px 10px", fontSize: "0.8rem" }}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(inviteUrl);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1800);
                    } catch {
                      // ignore
                    }
                  }}
                >
                  {copied ? "Copied" : "Copy"}
                </button>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(
                    `Join Saathi Group (${room.code}): ${inviteUrl}`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="pill-btn"
                  style={{
                    minHeight: "36px",
                    padding: "2px 10px",
                    fontSize: "0.8rem",
                    background: "var(--accent)",
                    color: "#fff",
                    borderColor: "var(--accent)",
                    textDecoration: "none",
                    display: "inline-flex",
                    alignItems: "center",
                  }}
                >
                  Share
                </a>
                <button
                  type="button"
                  class="pill-btn"
                  style={{ minHeight: "36px", padding: "2px 10px", fontSize: "0.8rem", color: "var(--danger)" }}
                  onClick={handleLeave}
                >
                  Leave
                </button>
              </div>
            </div>
          </section>

          {/* Compact Shared Destination Card */}
          <section class="card card-highlight" style={{ padding: "10px 12px" }}>
            <div class="row-between" style={{ gap: "8px", alignItems: "center" }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: "0.72rem", fontWeight: 700, color: "var(--muted)", textTransform: "uppercase" }}>
                  Destination{destSummaryText ? ` · ${destSummaryText}` : ""}
                </div>
                <strong style={{ fontSize: "1.05rem", display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {room.destinationName}
                </strong>
              </div>
              <div style={{ display: "flex", gap: "6px", flexShrink: 0 }}>
                <button
                  type="button"
                  class="pill-btn"
                  style={{ minHeight: "38px", padding: "2px 10px", fontSize: "0.8rem" }}
                  onClick={() => setEditingDest((v) => !v)}
                >
                  {editingDest ? "Close" : "Change"}
                </button>
                {room.destinationLat !== null && room.destinationLng !== null && (
                  <button
                    type="button"
                    class="btn btn-primary"
                    style={{ minHeight: "38px", padding: "4px 12px", fontSize: "0.82rem" }}
                    onClick={() =>
                      onNavigateDestination(room.destinationName, room.destinationLat, room.destinationLng)
                    }
                  >
                    Route
                  </button>
                )}
              </div>
            </div>

            {editingDest && (
              <div style={{ marginTop: "8px", display: "flex", flexDirection: "column", gap: "6px" }}>
                <div style={{ display: "flex", gap: "6px" }}>
                  <input
                    class="input"
                    style={{ flex: 1, minHeight: "42px" }}
                    placeholder="Search place…"
                    value={destQuery}
                    onInput={(e) => setDestQuery((e.target as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleSearchAndSetDestination();
                    }}
                  />
                  <button
                    type="button"
                    class="btn btn-primary"
                    style={{ minHeight: "42px", padding: "0 14px" }}
                    disabled={destBusy}
                    onClick={() => void handleSearchAndSetDestination()}
                  >
                    {destBusy ? "…" : "Set"}
                  </button>
                </div>
                <div class="wrap-row">
                  {DESTINATIONS.filter((d) => !d.shortcut || d.shortcut === "hospital")
                    .slice(0, 5)
                    .map((d) => {
                      const st = STOP_BY_ID[d.nearestStopId];
                      return (
                        <button
                          key={d.id}
                          type="button"
                          class="pill-btn"
                          style={{ fontSize: "0.75rem", minHeight: "32px", padding: "2px 10px" }}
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
              <div class="muted" style={{ fontSize: "0.78rem", fontWeight: 700, marginTop: "4px" }}>
                {destMsg}
              </div>
            )}
          </section>

          {/* Single Live Map — ALL members + destination + in-app routes */}
          <Suspense fallback={<div class="card">Loading map…</div>}>
            <GroupLiveMap
              room={room}
              myMemberId={myMemberId}
              myCoords={role === "monitor" && !monitorShareGps ? null : userCoords}
              selectedMemberId={selectedMember?.id ?? null}
              onSelectMember={(m) => {
                setSelectedMember(m);
                setShowSteps(false);
              }}
              onMemberRouteLoaded={(r) => setMemberRoute(r)}
              onDestRouteLoaded={(r) => setDestRoute(r)}
            />
          </Suspense>

          {/* Compact GPS row (only shown if needed or monitor toggle) */}
          {(role === "monitor" || !userCoords) && (
            <div class="row-between" style={{ padding: "0 4px", fontSize: "0.8rem" }}>
              <span class="muted">
                {role === "monitor" && !monitorShareGps
                  ? "Monitor view"
                  : gpsStatus === "denied"
                    ? "GPS blocked"
                    : "Getting GPS…"}
              </span>
              {role === "monitor" ? (
                <label style={{ display: "flex", alignItems: "center", gap: "6px", fontWeight: 700 }}>
                  <input
                    type="checkbox"
                    checked={monitorShareGps}
                    onChange={(e) => setMonitorShareGps((e.target as HTMLInputElement).checked)}
                  />
                  Show my pin
                </label>
              ) : (
                <button
                  type="button"
                  class="pill-btn"
                  style={{ minHeight: "30px", padding: "2px 10px", fontSize: "0.74rem" }}
                  onClick={onRequestFreshGps}
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {/* In-App Directions Card for Tapped Member (NO Google Maps!) */}
          {selectedMember && (
            <section class="card" style={{ padding: "10px 12px", borderColor: "#0284c7", borderWidth: "2px" }}>
              <div class="row-between">
                <div>
                  <strong>To {selectedMember.name}</strong>
                  {memberRoute && (
                    <div class="muted tabular" style={{ fontSize: "0.82rem", fontWeight: 700 }}>
                      {formatDistance(memberRoute.distanceM)} ·{" "}
                      {formatDuration(memberRoute.durationSec / 60)} walk
                    </div>
                  )}
                </div>
                <div style={{ display: "flex", gap: "6px" }}>
                  {memberRoute && memberRoute.maneuvers.length > 0 && (
                    <button
                      type="button"
                      class="pill-btn"
                      style={{ minHeight: "36px", padding: "2px 10px", fontSize: "0.78rem" }}
                      onClick={() => setShowSteps((v) => !v)}
                    >
                      {showSteps ? "Hide" : "Steps"}
                    </button>
                  )}
                  <button
                    type="button"
                    class="pill-btn"
                    style={{ minHeight: "36px", padding: "2px 10px", fontSize: "0.78rem" }}
                    onClick={() => {
                      setSelectedMember(null);
                      setMemberRoute(null);
                      setShowSteps(false);
                    }}
                  >
                    ✕
                  </button>
                </div>
              </div>
              {memberRoute?.maneuvers[0] && !showSteps && (
                <div style={{ fontSize: "0.84rem", marginTop: "6px", color: "var(--ink)" }}>
                  Next: <strong>{memberRoute.maneuvers[0].instruction}</strong>
                </div>
              )}
              {showSteps && memberRoute && (
                <ol style={{ margin: "8px 0 0", paddingLeft: "18px", fontSize: "0.82rem", display: "flex", flexDirection: "column", gap: "4px" }}>
                  {memberRoute.maneuvers.slice(0, 8).map((st, idx) => (
                    <li key={idx}>{st.instruction}</li>
                  ))}
                </ol>
              )}
            </section>
          )}

          {/* Compact Member Strip (tap any person to see in-app route!) */}
          <div class="wrap-row" style={{ gap: "6px" }}>
            {room.members.map((m) => {
              const isMe = m.id === myMemberId;
              const isSel = selectedMember?.id === m.id;
              const d =
                !isMe && userCoords && m.lat !== null && m.lng !== null
                  ? haversineMeters(userCoords.lat, userCoords.lng, m.lat, m.lng)
                  : null;
              const dot = isMe ? "#0284c7" : m.role === "monitor" ? "#7c3aed" : "#15803d";
              return (
                <button
                  key={m.id}
                  type="button"
                  class="pill-btn"
                  style={{
                    minHeight: "40px",
                    padding: "4px 12px",
                    fontSize: "0.82rem",
                    borderColor: isSel ? "#0284c7" : "var(--border)",
                    borderWidth: isSel ? "2px" : "1px",
                    background: isSel ? "#e0f2fe" : "var(--surface)",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                  }}
                  onClick={() => {
                    if (!isMe) {
                      setSelectedMember(m);
                      setShowSteps(false);
                    }
                  }}
                >
                  <span style={{ width: "9px", height: "9px", borderRadius: "999px", background: dot }} />
                  <strong>{isMe ? "You" : m.name}</strong>
                  <span class="muted tabular" style={{ fontSize: "0.74rem" }}>
                    {d !== null
                      ? formatDistance(d)
                      : m.role === "monitor"
                        ? "Monitor"
                        : m.lat !== null
                          ? formatAgeShort(m.updatedAt)
                          : "—"}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      ) : entryMode === "pick" ? (
        /* STEP 1: Just 2 big clear buttons */
        <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginTop: "8px" }}>
          <h2 class="heading-lg">Group Travel</h2>
          <button
            type="button"
            class="btn btn-accent btn-block"
            style={{ minHeight: "68px", fontSize: "1.15rem" }}
            onClick={() => {
              setErr(null);
              setEntryMode("create");
            }}
          >
            Create Group
          </button>
          <button
            type="button"
            class="btn btn-primary btn-block"
            style={{ minHeight: "68px", fontSize: "1.15rem" }}
            onClick={() => {
              setErr(null);
              setEntryMode("join");
            }}
          >
            Join Group
          </button>
          {familyPhone.trim() && (
            <a href={`tel:${familyPhone.trim()}`} class="btn btn-block" style={{ marginTop: "8px" }}>
              <IconPhone size={20} />
              <span>Call Family</span>
            </a>
          )}
        </div>
      ) : (
        /* STEP 2: Minimal Create or Join Form */
        <section class="card" style={{ display: "flex", flexDirection: "column", gap: "12px", marginTop: "8px" }}>
          <div class="row-between">
            <h2 class="heading-md">{entryMode === "create" ? "Create Group" : "Join Group"}</h2>
            <button
              type="button"
              class="pill-btn"
              style={{ minHeight: "34px", padding: "2px 10px" }}
              onClick={() => {
                setErr(null);
                setEntryMode("pick");
              }}
            >
              Back
            </button>
          </div>

          {entryMode === "join" && (
            <input
              id="group-join-code"
              class="input"
              style={{ fontSize: "1.3rem", fontWeight: 800, letterSpacing: "0.14em", textAlign: "center" }}
              placeholder="Enter 6-letter code"
              value={joinCode}
              onInput={(e) => setJoinCode(cleanCode((e.target as HTMLInputElement).value))}
            />
          )}

          <input
            id="group-my-name"
            class="input"
            placeholder="Your name"
            value={myName}
            onInput={(e) => setMyName((e.target as HTMLInputElement).value)}
          />

          <div class="grid-2">
            <button
              type="button"
              class={`btn ${role === "traveler" ? "btn-primary" : ""}`}
              style={{ minHeight: "46px" }}
              onClick={() => setRole("traveler")}
            >
              Traveler
            </button>
            <button
              type="button"
              class={`btn ${role === "monitor" ? "btn-primary" : ""}`}
              style={{ minHeight: "46px" }}
              onClick={() => setRole("monitor")}
            >
              Monitor
            </button>
          </div>

          {err && (
            <div class="status-banner status-safety" role="alert">
              {err}
            </div>
          )}

          <button
            type="button"
            class={`btn btn-block ${entryMode === "create" ? "btn-accent" : "btn-primary"}`}
            style={{ minHeight: "54px" }}
            disabled={busy}
            onClick={entryMode === "create" ? handleCreate : handleJoin}
          >
            {busy ? "Please wait…" : entryMode === "create" ? "Start Group" : "Join Group"}
          </button>
        </section>
      )}
    </main>
  );
}
