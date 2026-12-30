import { useEffect, useRef } from "preact/hooks";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { GroupMemberClient, GroupRoomClient } from "../lib/api";
import { fetchStreetRoute } from "../lib/routing";

/**
 * Shows ALL group members on the same live OpenStreetMap.
 * Tap any member pin (or row) to draw the real OSRM street route from YOU to THAT MEMBER.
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
  const routeRef = useRef<L.Polyline | null>(null);

  useEffect(() => {
    const el = elRef.current;
    if (!el || mapRef.current) return;
    const centerLat = myCoords?.lat ?? room.destinationLat ?? 19.8809;
    const centerLng = myCoords?.lng ?? room.destinationLng ?? 75.3168;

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
      routeRef.current = null;
    };
  }, []);

  // Draw all member pins + shared destination
  useEffect(() => {
    const grp = pinsRef.current;
    const map = mapRef.current;
    if (!grp || !map) return;
    grp.clearLayers();
    const boundsPts: Array<[number, number]> = [];

    if (room.destinationLat !== null && room.destinationLng !== null) {
      L.circleMarker([room.destinationLat, room.destinationLng], {
        radius: 9,
        fillColor: "#dc2626",
        color: "#ffffff",
        weight: 2.5,
        fillOpacity: 1,
      })
        .bindPopup(`<strong>Destination: ${room.destinationName}</strong>`)
        .addTo(grp);
      boundsPts.push([room.destinationLat, room.destinationLng]);
    }

    for (const m of room.members) {
      const lat = m.id === myMemberId && myCoords ? myCoords.lat : m.lat;
      const lng = m.id === myMemberId && myCoords ? myCoords.lng : m.lng;
      if (lat === null || lng === null) continue;
      const isMe = m.id === myMemberId;
      const isSel = m.id === selectedMemberId;
      const color = isMe ? "#0284c7" : m.role === "monitor" ? "#7c3aed" : "#15803d";

      const marker = L.circleMarker([lat, lng], {
        radius: isSel ? 12 : isMe ? 9 : 8,
        fillColor: color,
        color: isSel ? "#fde047" : "#ffffff",
        weight: isSel ? 4 : 2.5,
        fillOpacity: 1,
      }).addTo(grp);
      marker.bindTooltip(`${m.name}${isMe ? " (You)" : m.role === "monitor" ? " (Monitoring)" : ""}`, {
        permanent: true,
        direction: "top",
        offset: [0, -8],
      });
      if (!isMe) {
        marker.on("click", () => onSelectMember(m));
      }
      boundsPts.push([lat, lng]);
    }

    if (boundsPts.length >= 2 && !routeRef.current) {
      map.fitBounds(boundsPts, { padding: [40, 40], maxZoom: 15 });
    } else if (boundsPts.length === 1) {
      map.setView(boundsPts[0]!, 15);
    }
  }, [room.members, room.destinationLat, room.destinationLng, myMemberId, myCoords?.lat, myCoords?.lng, selectedMemberId]);

  // Draw route directly from ME to SELECTED GROUP MEMBER
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (routeRef.current) {
      routeRef.current.remove();
      routeRef.current = null;
    }
    const target = room.members.find((m) => m.id === selectedMemberId);
    const me = room.members.find((m) => m.id === myMemberId);
    const fromPt = myCoords ?? (me?.lat != null && me?.lng != null ? { lat: me.lat, lng: me.lng } : null);
    if (!fromPt || !target || target.lat === null || target.lng === null || target.id === myMemberId) return;

    let cancelled = false;
    fetchStreetRoute(fromPt, { lat: target.lat, lng: target.lng }, "foot").then((res) => {
      if (cancelled || !mapRef.current) return;
      const poly = L.polyline(res.coords, {
        color: "#0284c7",
        weight: 6,
        opacity: 0.92,
        dashArray: "9 7",
      }).addTo(mapRef.current);
      routeRef.current = poly;
      mapRef.current.fitBounds(poly.getBounds(), { padding: [40, 40], maxZoom: 16 });
    });
    return () => {
      cancelled = true;
    };
  }, [selectedMemberId, room.members, myMemberId, myCoords?.lat, myCoords?.lng]);

  return (
    <div
      ref={elRef}
      style={{
        width: "100%",
        height: "320px",
        borderRadius: "14px",
        border: "2px solid var(--border)",
        background: "#e3edf5",
        zIndex: 1,
      }}
      aria-label="Live group travel OpenStreetMap"
    />
  );
}
