import { useEffect, useRef } from "preact/hooks";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { GroupMemberClient, GroupRoomClient } from "../lib/api";
import { fetchStreetRoute } from "../lib/routing";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[1]![0]!).toUpperCase();
}

function isFresh(updatedAt: string): boolean {
  const ts = new Date(updatedAt).getTime();
  return Number.isFinite(ts) && Date.now() - ts < 90_000;
}

function createMemberIcon(args: {
  name: string;
  isMe: boolean;
  isSelected: boolean;
  role: "traveler" | "monitor";
  fresh: boolean;
}): L.DivIcon {
  const { name, isMe, isSelected, role, fresh } = args;
  const bg = isMe ? "#0284c7" : role === "monitor" ? "#7c3aed" : "#15803d";
  const ring = isSelected ? "#facc15" : "#ffffff";
  const size = isSelected ? 40 : isMe ? 36 : 34;
  const initials = escapeHtml(getInitials(name));
  const safeName = escapeHtml(isMe ? "You" : name);
  const badgeText = role === "monitor" ? " · Monitor" : "";
  const pulse = isMe
    ? `<span style="position:absolute;inset:-6px;border-radius:999px;border:2px solid #0284c7;opacity:0.45;"></span>`
    : "";
  const statusDot =
    fresh
      ? `<span style="position:absolute;right:-1px;bottom:-1px;width:11px;height:11px;border-radius:999px;background:#22c55e;border:2px solid #fff;"></span>`
      : `<span style="position:absolute;right:-1px;bottom:-1px;width:11px;height:11px;border-radius:999px;background:#94a3b8;border:2px solid #fff;"></span>`;
  const symbol =
    role === "monitor" && !isMe
      ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`
      : `<span style="color:#fff;font-weight:800;font-size:12px;line-height:1;">${initials}</span>`;

  return L.divIcon({
    className: "saathi-group-pin",
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `
      <div style="position:relative;width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;">
        ${pulse}
        <div style="width:${size}px;height:${size}px;border-radius:999px;background:${bg};border:3px solid ${ring};box-shadow:0 3px 10px rgba(0,0,0,0.28);display:flex;align-items:center;justify-content:center;">
          ${symbol}
        </div>
        ${statusDot}
        <div style="position:absolute;top:-22px;left:50%;transform:translateX(-50%);white-space:nowrap;background:rgba(15,23,42,0.88);color:#fff;font-size:11px;font-weight:700;padding:2px 7px;border-radius:999px;box-shadow:0 1px 4px rgba(0,0,0,0.25);">
          ${safeName}${badgeText}
        </div>
      </div>
    `,
  });
}

function createDestinationIcon(label: string): L.DivIcon {
  const safeLabel = escapeHtml(label.length > 22 ? `${label.slice(0, 21)}…` : label);
  return L.divIcon({
    className: "saathi-dest-pin",
    iconSize: [38, 38],
    iconAnchor: [19, 34],
    html: `
      <div style="position:relative;width:38px;height:38px;display:flex;align-items:center;justify-content:center;">
        <div style="position:absolute;top:-23px;left:50%;transform:translateX(-50%);white-space:nowrap;background:#b91c1c;color:#fff;font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;box-shadow:0 2px 6px rgba(0,0,0,0.28);">
          ${safeLabel}
        </div>
        <div style="width:32px;height:32px;border-radius:999px 999px 999px 0;transform:rotate(-45deg);background:#dc2626;border:3px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;">
          <svg style="transform:rotate(45deg);" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>
        </div>
      </div>
    `,
  });
}

/**
 * Single shared OpenStreetMap for the entire group:
 * - Shows every member with custom avatar pins (You=blue, Travelers=green, Monitor=purple)
 * - Shows the shared destination flag (red) editable by anyone
 * - Draws YOUR live street route to the shared destination (solid green)
 * - Tap any member to ALSO draw the street route from YOU -> THAT MEMBER (dashed blue)
 */
export default function GroupLiveMap({
  room,
  myMemberId,
  myCoords,
  selectedMemberId,
  onSelectMember,
}: {
  room: GroupRoomClient;
  myMemberId: string | null;
  myCoords: { lat: number; lng: number } | null;
  selectedMemberId: string | null;
  onSelectMember: (member: GroupMemberClient) => void;
}) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const pinsRef = useRef<L.LayerGroup | null>(null);
  const destRouteRef = useRef<L.Polyline | null>(null);
  const memberRouteRef = useRef<L.Polyline | null>(null);
  const lastFitKeyRef = useRef<string>("");

  const collectPoints = (): Array<[number, number]> => {
    const pts: Array<[number, number]> = [];
    if (room.destinationLat !== null && room.destinationLng !== null) {
      pts.push([room.destinationLat, room.destinationLng]);
    }
    for (const m of room.members) {
      const lat = m.id === myMemberId && myCoords ? myCoords.lat : m.lat;
      const lng = m.id === myMemberId && myCoords ? myCoords.lng : m.lng;
      if (lat !== null && lng !== null) pts.push([lat, lng]);
    }
    if (myCoords && !room.members.some((m) => m.id === myMemberId)) {
      pts.push([myCoords.lat, myCoords.lng]);
    }
    return pts;
  };

  const fitAll = () => {
    const map = mapRef.current;
    if (!map) return;
    const pts = collectPoints();
    if (pts.length >= 2) {
      map.fitBounds(pts, { padding: [52, 42], maxZoom: 15 });
    } else if (pts.length === 1) {
      map.setView(pts[0]!, 15);
    }
  };

  useEffect(() => {
    const el = elRef.current;
    if (!el || mapRef.current) return;
    const centerLat = myCoords?.lat ?? room.destinationLat ?? 19.8762;
    const centerLng = myCoords?.lng ?? room.destinationLng ?? 75.3433;

    const map = L.map(el, { zoomControl: true }).setView([centerLat, centerLng], 13);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "© OpenStreetMap",
    }).addTo(map);
    pinsRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      pinsRef.current = null;
      destRouteRef.current = null;
      memberRouteRef.current = null;
      lastFitKeyRef.current = "";
    };
  }, []);

  // Draw all member pins + shared destination flag
  useEffect(() => {
    const grp = pinsRef.current;
    const map = mapRef.current;
    if (!grp || !map) return;
    grp.clearLayers();

    if (room.destinationLat !== null && room.destinationLng !== null) {
      L.marker([room.destinationLat, room.destinationLng], {
        icon: createDestinationIcon(room.destinationName),
        zIndexOffset: 500,
      })
        .bindPopup(
          `<strong>${escapeHtml(room.destinationName)}</strong><br/>Shared destination${
            room.destinationUpdatedBy ? `<br/>Set by ${escapeHtml(room.destinationUpdatedBy)}` : ""
          }`
        )
        .addTo(grp);
    }

    const drawnIds = new Set<string>();
    for (const m of room.members) {
      const isMe = m.id === myMemberId;
      const lat = isMe && myCoords ? myCoords.lat : m.lat;
      const lng = isMe && myCoords ? myCoords.lng : m.lng;
      if (lat === null || lng === null) continue;
      drawnIds.add(m.id);
      const isSel = m.id === selectedMemberId;
      const marker = L.marker([lat, lng], {
        icon: createMemberIcon({
          name: m.name,
          isMe,
          isSelected: isSel,
          role: m.role,
          fresh: isMe ? Boolean(myCoords) : isFresh(m.updatedAt),
        }),
        zIndexOffset: isSel ? 900 : isMe ? 700 : 600,
      }).addTo(grp);

      if (!isMe) {
        marker.on("click", () => onSelectMember(m));
      }
    }

    // Even if server hasn't echoed my member row yet, still show my pin immediately!
    if (myCoords && (!myMemberId || !drawnIds.has(myMemberId))) {
      L.marker([myCoords.lat, myCoords.lng], {
        icon: createMemberIcon({
          name: "You",
          isMe: true,
          isSelected: false,
          role: "traveler",
          fresh: true,
        }),
        zIndexOffset: 700,
      }).addTo(grp);
    }

    // Auto-fit when room code, member count with GPS, or destination changes
    const gpsMemberCount = room.members.filter((m) => m.lat !== null && m.lng !== null).length;
    const fitKey = `${room.code}|${room.destinationLat},${room.destinationLng}|${gpsMemberCount}|${myCoords ? 1 : 0}`;
    if (fitKey !== lastFitKeyRef.current) {
      lastFitKeyRef.current = fitKey;
      fitAll();
    }
  }, [
    room.code,
    room.members,
    room.destinationName,
    room.destinationLat,
    room.destinationLng,
    room.destinationUpdatedBy,
    myMemberId,
    myCoords?.lat,
    myCoords?.lng,
    selectedMemberId,
  ]);

  // Draw route from YOU (or first active traveler if monitor has no GPS) -> SHARED DESTINATION
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (destRouteRef.current) {
      destRouteRef.current.remove();
      destRouteRef.current = null;
    }
    if (room.destinationLat === null || room.destinationLng === null) return;

    const me = room.members.find((m) => m.id === myMemberId);
    const firstTraveler = room.members.find(
      (m) => m.role === "traveler" && m.lat !== null && m.lng !== null
    );
    const fromPt =
      myCoords ??
      (me?.lat != null && me?.lng != null ? { lat: me.lat, lng: me.lng } : null) ??
      (firstTraveler ? { lat: firstTraveler.lat!, lng: firstTraveler.lng! } : null);
    if (!fromPt) return;

    let cancelled = false;
    fetchStreetRoute(
      fromPt,
      { lat: room.destinationLat, lng: room.destinationLng },
      "driving"
    ).then((res) => {
      if (cancelled || !mapRef.current) return;
      const poly = L.polyline(res.coords, {
        color: "#15803d",
        weight: 6,
        opacity: 0.88,
      }).addTo(mapRef.current);
      destRouteRef.current = poly;
    });

    return () => {
      cancelled = true;
    };
  }, [
    room.destinationLat,
    room.destinationLng,
    myMemberId,
    myCoords?.lat,
    myCoords?.lng,
    room.members.map((m) => `${m.id}:${m.lat !== null ? m.lat.toFixed(4) : "n"},${m.lng !== null ? m.lng.toFixed(4) : "n"}`).join("|"),
  ]);

  // Draw route directly from YOU -> SELECTED GROUP MEMBER (dashed blue)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (memberRouteRef.current) {
      memberRouteRef.current.remove();
      memberRouteRef.current = null;
    }
    const target = room.members.find((m) => m.id === selectedMemberId);
    const me = room.members.find((m) => m.id === myMemberId);
    const fromPt =
      myCoords ?? (me?.lat != null && me?.lng != null ? { lat: me.lat, lng: me.lng } : null);
    if (!fromPt || !target || target.lat === null || target.lng === null || target.id === myMemberId) {
      return;
    }

    let cancelled = false;
    fetchStreetRoute(fromPt, { lat: target.lat, lng: target.lng }, "foot").then((res) => {
      if (cancelled || !mapRef.current) return;
      const poly = L.polyline(res.coords, {
        color: "#0284c7",
        weight: 5,
        opacity: 0.95,
        dashArray: "9 7",
      }).addTo(mapRef.current);
      memberRouteRef.current = poly;
      mapRef.current.fitBounds(poly.getBounds(), { padding: [54, 44], maxZoom: 16 });
    });

    return () => {
      cancelled = true;
    };
  }, [selectedMemberId, myMemberId, myCoords?.lat, myCoords?.lng, room.members]);

  return (
    <div style={{ position: "relative", width: "100%" }}>
      <div
        ref={elRef}
        style={{
          width: "100%",
          height: "360px",
          borderRadius: "16px",
          border: "2px solid var(--border)",
          background: "#e3edf5",
          zIndex: 1,
        }}
        aria-label="Live group travel OpenStreetMap"
      />
      <button
        type="button"
        onClick={fitAll}
        style={{
          position: "absolute",
          right: "10px",
          bottom: "24px",
          zIndex: 450,
          background: "#ffffff",
          color: "#0f172a",
          border: "1.5px solid #cbd5e1",
          borderRadius: "999px",
          padding: "7px 12px",
          fontSize: "0.78rem",
          fontWeight: 800,
          boxShadow: "0 2px 8px rgba(0,0,0,0.2)",
          cursor: "pointer",
        }}
      >
        Show Everyone
      </button>
    </div>
  );
}
