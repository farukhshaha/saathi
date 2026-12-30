import { lazy, Suspense } from "preact/compat";
import { useEffect, useState } from "preact/hooks";
import { STOP_BY_ID } from "../data";
import {
  createGroupApi,
  fetchGroupApi,
  joinGroupApi,
  leaveGroupApi,
  updateGroupLocationApi,
  type GroupMemberClient,
  type GroupRoomClient,
} from "../lib/api";
import { haversineMeters } from "../lib/geo";
import type { Lang } from "../types/transit";
import { IconFamily, IconPhone } from "../components/Icons";

const GroupLiveMap = lazy(() => import("../components/GroupLiveMap"));

export function GroupScreen({
  lang,
  defaultDestinationName,
  defaultDestinationStopId,
  userCoords,
  familyPhone,
  initialJoinCode,
  onUpdatePhone,
}: {
  lang: Lang;
  defaultDestinationName: string;
  defaultDestinationStopId?: string;
  userCoords: { lat: number; lng: number } | null;
  familyPhone: string;
  initialJoinCode?: string | null;
  onUpdatePhone: (phone: string) => void;
}) {
  const [room, setRoom] = useState<GroupRoomClient | null>(null);
  const [myMemberId, setMyMemberId] = useState<string | null>(() => {
    try {
      return localStorage.getItem("saathi-group-member-id");
    } catch {
      return null;
    }
  });
  const [myName, setMyName] = useState("");
  const [tripName, setTripName] = useState("");
  const [joinCode, setJoinCode] = useState(initialJoinCode ?? "");
  const [role, setRole] = useState<"traveler" | "monitor">("traveler");
  const [consent, setConsent] = useState(false);
  const [selectedMember, setSelectedMember] = useState<GroupMemberClient | null>(null);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Restore saved group room on mount
  useEffect(() => {
    const savedCode = initialJoinCode || localStorage.getItem("saathi-group-code");
    if (savedCode && !initialJoinCode) {
      fetchGroupApi(savedCode).then((r) => {
        if (r) setRoom(r);
      });
    }
  }, []);

  // Poll live group locations + push my GPS every 10 seconds while inside a group
  useEffect(() => {
    if (!room) return;
    const tick = async () => {
      if (myMemberId && userCoords) {
        const updated = await updateGroupLocationApi({
          code: room.code,
          memberId: myMemberId,
          lat: userCoords.lat,
          lng: userCoords.lng,
        });
        if (updated) {
          setRoom(updated);
          return;
        }
      }
      const fresh = await fetchGroupApi(room.code);
      if (fresh) setRoom(fresh);
    };
    const id = setInterval(() => void tick(), 10_000);
    return () => clearInterval(id);
  }, [room?.code, myMemberId, userCoords?.lat, userCoords?.lng]);

  const handleCreate = async () => {
    if (!consent) {
      setErr("Please tick the consent box to start sharing inside this group.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const destStop = defaultDestinationStopId ? STOP_BY_ID[defaultDestinationStopId] : undefined;
      const created = await createGroupApi({
        name: tripName.trim() || `${defaultDestinationName} Trip`,
        destinationName: defaultDestinationName,
        destinationLat: destStop?.lat ?? null,
        destinationLng: destStop?.lng ?? null,
        memberName: myName.trim() || "Me",
        role,
        lat: userCoords?.lat ?? null,
        lng: userCoords?.lng ?? null,
      });
      setRoom(created);
      if (created.memberId) {
        setMyMemberId(created.memberId);
        localStorage.setItem("saathi-group-member-id", created.memberId);
      }
      localStorage.setItem("saathi-group-code", created.code);
    } catch {
      setErr("Could not create group right now (check internet).");
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async () => {
    if (!joinCode.trim()) {
      setErr("Enter the 6-character group code.");
      return;
    }
    if (!consent) {
      setErr("Please tick the consent box before joining.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const joined = await joinGroupApi({
        code: joinCode.trim().toUpperCase(),
        memberName: myName.trim() || (role === "monitor" ? "Parent / Guardian" : "Friend"),
        role,
        lat: role === "traveler" ? userCoords?.lat ?? null : null,
        lng: role === "traveler" ? userCoords?.lng ?? null : null,
      });
      setRoom(joined);
      if (joined.memberId) {
        setMyMemberId(joined.memberId);
        localStorage.setItem("saathi-group-member-id", joined.memberId);
      }
      localStorage.setItem("saathi-group-code", joined.code);
    } catch {
      setErr("Group code not found or expired.");
    } finally {
      setBusy(false);
    }
  };

  const handleLeave = async () => {
    if (!room) return;
    if (myMemberId) await leaveGroupApi(room.code, myMemberId);
    localStorage.removeItem("saathi-group-code");
    localStorage.removeItem("saathi-group-member-id");
    setRoom(null);
    setSelectedMember(null);
  };

  const inviteUrl = room ? `${window.location.origin}/?group=${room.code}` : "";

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
            : "Group Travel & Family Monitoring"}
      </h2>

      {/* Active Group Room */}
      {room ? (
        <>
          {/* Calm Prominent Monitoring Badge */}
          <div
            class="status-banner"
            style={{
              background: room.monitoringCount > 0 ? "#f3e8ff" : "var(--surface-muted)",
              borderColor: room.monitoringCount > 0 ? "#7c3aed" : "var(--border)",
              color: room.monitoringCount > 0 ? "#5b21b6" : "var(--ink)",
            }}
            role="status"
          >
            <IconFamily size={20} />
            <span>
              <strong>
                {room.monitoringCount === 1
                  ? "1 member is monitoring"
                  : `${room.monitoringCount} members monitoring`}
              </strong>
              {room.monitorNames.length > 0 ? ` (${room.monitorNames.join(", ")})` : ""} ·{" "}
              {room.travelerCount} traveling
            </span>
          </div>

          <section class="card" style={{ padding: "12px 14px" }}>
            <div class="row-between">
              <div>
                <div class="section-label">Group Code: {room.code}</div>
                <strong>{room.name}</strong>
                <div class="muted" style={{ fontSize: "0.82rem" }}>
                  Destination: {room.destinationName}
                </div>
              </div>
              <button
                type="button"
                class="pill-btn"
                style={{ minHeight: "40px", padding: "4px 12px" }}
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
                `Join my Saathi trip to ${room.destinationName} (Travel together or Monitor): ${inviteUrl}`
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn-accent btn-block"
              style={{ marginTop: "10px", minHeight: "46px" }}
            >
              Share Invite on WhatsApp ↗
            </a>
          </section>

          {/* Same Live Map Showing ALL Group Members */}
          <Suspense fallback={<div class="card">Loading group map…</div>}>
            <GroupLiveMap
              room={room}
              myMemberId={myMemberId}
              myCoords={userCoords}
              selectedMemberId={selectedMember?.id ?? null}
              onSelectMember={(m) => setSelectedMember(m)}
            />
          </Suspense>

          {/* Selected Member Route Box (How to reach them!) */}
          {selectedMember && (
            <section class="card card-highlight" style={{ padding: "12px 14px" }}>
              <div class="row-between">
                <strong>Route to {selectedMember.name}</strong>
                <span class="badge badge-reported tabular">
                  {distToSelected !== null
                    ? distToSelected >= 1000
                      ? `${(distToSelected / 1000).toFixed(2)} km`
                      : `${distToSelected} m`
                    : "Waiting GPS"}
                </span>
              </div>
              {distToSelected !== null && (
                <p class="muted" style={{ fontSize: "0.84rem", marginTop: "6px" }}>
                  Walk ~{Math.max(1, Math.round(distToSelected / 75))} min · Auto est. ₹
                  {Math.max(10, Math.round(((distToSelected * 1.25) / 1000) * 10))} (@ ₹10/km)
                </p>
              )}
              {selectedMember.lat !== null && selectedMember.lng !== null && (
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${selectedMember.lat},${selectedMember.lng}&travelmode=walking`}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="btn btn-primary btn-block"
                  style={{ marginTop: "8px", minHeight: "44px" }}
                >
                  Open Directions to {selectedMember.name} ↗
                </a>
              )}
            </section>
          )}

          {/* Member List — tap any member to route directly to them! */}
          <section class="card" style={{ padding: "12px 14px" }}>
            <p class="section-label" style={{ marginBottom: "8px" }}>
              Members (tap someone to reach them)
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {room.members.map((m) => {
                const isMe = m.id === myMemberId;
                const d =
                  !isMe && userCoords && m.lat !== null && m.lng !== null
                    ? Math.round(haversineMeters(userCoords.lat, userCoords.lng, m.lat, m.lng))
                    : null;
                return (
                  <button
                    key={m.id}
                    type="button"
                    class={`btn btn-block ${selectedMember?.id === m.id ? "btn-primary" : ""}`}
                    style={{ justifyContent: "space-between", minHeight: "48px", fontSize: "0.9rem" }}
                    onClick={() => {
                      if (!isMe) setSelectedMember(m);
                    }}
                  >
                    <span>
                      {m.name} {isMe ? "(You)" : ""}
                    </span>
                    <span
                      class={`badge ${m.role === "monitor" ? "badge-sample" : "badge-verified"}`}
                      style={{ fontSize: "0.72rem" }}
                    >
                      {m.role === "monitor"
                        ? "Monitoring"
                        : d !== null
                          ? `${d} m`
                          : "Traveling"}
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
      ) : (
        <>
          {/* Create or Join Group */}
          <section class="card" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <p class="section-label">Your Name &amp; Role</p>
            <input
              class="input"
              placeholder="Your name (e.g. Farukh / Aaji / Papa)"
              value={myName}
              onInput={(e) => setMyName((e.target as HTMLInputElement).value)}
            />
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
            <label style={{ display: "flex", gap: "8px", alignItems: "flex-start", fontSize: "0.82rem", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent((e.target as HTMLInputElement).checked)}
                style={{ width: "20px", height: "20px", marginTop: "2px" }}
              />
              <span>
                I consent to share status/location only inside this temporary 24-hour group link. I can stop anytime.
              </span>
            </label>
          </section>

          <section class="card" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <p class="section-label">Start a New Group Trip</p>
            <input
              class="input"
              placeholder={`Trip name (e.g. ${defaultDestinationName})`}
              value={tripName}
              onInput={(e) => setTripName((e.target as HTMLInputElement).value)}
            />
            <button type="button" class="btn btn-accent btn-block" disabled={busy} onClick={handleCreate}>
              Create Group &amp; Get Share Link
            </button>
          </section>

          <section class="card" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <p class="section-label">Join with Group Code</p>
            <input
              class="input"
              placeholder="6-character code (e.g. A3F9C2)"
              value={joinCode}
              onInput={(e) => setJoinCode((e.target as HTMLInputElement).value.toUpperCase())}
            />
            <button type="button" class="btn btn-primary btn-block" disabled={busy} onClick={handleJoin}>
              Join Group
            </button>
          </section>

          {err && (
            <div class="status-banner status-safety" role="alert">
              {err}
            </div>
          )}
        </>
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
