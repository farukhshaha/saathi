import crypto from "node:crypto";
import {
  addFeedback,
  addReport,
  createShareEntry,
  getAnalytics,
  getApiStatus,
  getReports,
  getShareEntry,
  handleCheckBus,
  handleCreateGroup,
  handleGetGroup,
  handleJoinGroup,
  handleLeaveGroup,
  handleListVoices,
  handleLiveToken,
  handleLocate,
  handleSearchPlace,
  handleTts,
  handleUnderstand,
  handleUpdateGroupDestination,
  handleUpdateGroupLocation,
  patchShareEntry,
} from "../../server/handlers";

const HEADERS: Record<string, string> = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(self), microphone=(self), geolocation=(self)",
};

function json(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), { status, headers: HEADERS });
}

export default async (req: Request): Promise<Response> => {
  const url = new URL(req.url);
  // Normalize path whether invoked via redirect (/api/...) or directly (/.netlify/functions/api/...)
  const rawPath = url.pathname.replace(/^\/\.netlify\/functions\/api/, "/api");
  const path = rawPath.startsWith("/api") ? rawPath : `/api${rawPath}`;

  try {
    if (req.method === "GET" && path === "/api/health") {
      return json(200, { ok: true, runtime: "netlify-functions", ts: new Date().toISOString() });
    }
    if (req.method === "GET" && path === "/api/status") {
      return json(200, getApiStatus());
    }
    if (req.method === "GET" && path === "/api/analytics") {
      return json(200, getAnalytics());
    }
    if (req.method === "GET" && path === "/api/voices") {
      const lang = (url.searchParams.get("lang") ?? undefined) as "mr" | "hi" | "en" | undefined;
      return json(200, await handleListVoices(lang));
    }
    if (req.method === "POST" && path === "/api/search-place") {
      return json(200, await handleSearchPlace(await req.json()));
    }
    if (req.method === "POST" && path === "/api/locate") {
      const body = await req.json();
      const result = await handleLocate(body);
      return json(result.ok ? 200 : 400, result);
    }
    if (req.method === "POST" && path === "/api/tts") {
      const body = await req.json();
      return json(200, await handleTts(body));
    }
    if (req.method === "POST" && path === "/api/understand") {
      const body = await req.json();
      return json(200, await handleUnderstand(body));
    }
    if (req.method === "POST" && path === "/api/check-bus") {
      const body = await req.json();
      return json(200, await handleCheckBus(body));
    }
    if (req.method === "POST" && path === "/api/live-token") {
      const body = await req.json();
      return json(200, await handleLiveToken(body));
    }
    if (req.method === "GET" && path === "/api/reports") {
      return json(200, { reports: getReports() });
    }
    if (req.method === "POST" && path === "/api/reports") {
      const body = (await req.json()) as Record<string, unknown>;
      const id =
        typeof body.id === "string" && body.id.trim()
          ? body.id.trim().slice(0, 80)
          : crypto.randomUUID();
      const res = addReport({
        id,
        stopId: String(body.stopId ?? "").trim(),
        kind: String(body.kind ?? "broken_footpath") as never,
        note: String(body.note ?? "").trim().slice(0, 240),
        createdAt: new Date().toISOString(),
        isSample: false,
        syncStatus: "synced",
      });
      return json(res.duplicate ? 200 : 201, res);
    }
    if (req.method === "POST" && path === "/api/feedback") {
      const body = (await req.json()) as Record<string, unknown>;
      return json(
        201,
        addFeedback({
          id: typeof body.id === "string" ? body.id : crypto.randomUUID(),
          stopId: String(body.stopId ?? "unknown"),
          rating: String(body.rating ?? "easy") as "easy" | "okay" | "hard",
          profile: String(body.profile ?? "senior"),
          createdAt: new Date().toISOString(),
        })
      );
    }
    if (req.method === "POST" && path === "/api/share") {
      const body = (await req.json()) as Record<string, unknown>;
      return json(
        201,
        createShareEntry({
          routeSummary: String(body.routeSummary ?? "Planned trip").slice(0, 120),
          destinationName: String(body.destinationName ?? "Destination").slice(0, 120),
          currentStep: String(body.currentStep ?? "Preparing trip").slice(0, 240),
          arrived: Boolean(body.arrived),
        })
      );
    }
    if (req.method === "PATCH" && path === "/api/share") {
      const body = (await req.json()) as Record<string, unknown>;
      const updated = patchShareEntry(String(body.token ?? ""), {
        ...(body.currentStep !== undefined ? { currentStep: String(body.currentStep) } : {}),
        ...(body.arrived !== undefined ? { arrived: Boolean(body.arrived) } : {}),
        ...(body.routeSummary !== undefined ? { routeSummary: String(body.routeSummary) } : {}),
      });
      if (!updated) return json(404, { error: "Share link not found" });
      return json(200, updated);
    }
    if (req.method === "GET" && path === "/api/share") {
      const entry = getShareEntry(url.searchParams.get("token") ?? "");
      if (!entry) return json(404, { error: "Share link not found" });
      return json(200, entry);
    }
    if (req.method === "POST" && path === "/api/group") {
      return json(201, await handleCreateGroup(await req.json()));
    }
    if (req.method === "POST" && path === "/api/group/join") {
      const room = await handleJoinGroup(await req.json());
      return room ? json(200, room) : json(404, { error: "Group code not found or expired" });
    }
    if (req.method === "POST" && path === "/api/group/location") {
      const room = await handleUpdateGroupLocation(await req.json());
      return room ? json(200, room) : json(404, { error: "Group or member not found" });
    }
    if (req.method === "POST" && path === "/api/group/destination") {
      const room = await handleUpdateGroupDestination(await req.json());
      return room ? json(200, room) : json(404, { error: "Group not found or invalid destination" });
    }
    if (req.method === "POST" && path === "/api/group/leave") {
      return json(200, (await handleLeaveGroup(await req.json())) ?? { ok: true });
    }
    if (req.method === "GET" && path === "/api/group") {
      const room = await handleGetGroup(url.searchParams.get("code") ?? "");
      return room ? json(200, room) : json(404, { error: "Group code not found or expired" });
    }
    return json(404, { error: `API route not found: ${path}` });
  } catch (err) {
    return json(500, {
      error: err instanceof Error ? err.message : "Server error",
    });
  }
};
