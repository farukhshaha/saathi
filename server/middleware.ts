import type { IncomingMessage, ServerResponse } from "node:http";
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
} from "./handlers";
import { checkRateLimit } from "./rateLimit";

const ALLOWED_BARRIER_KINDS = new Set([
  "broken_footpath",
  "ramp_blocked",
  "no_shelter",
  "bus_late",
  "crowded",
]);
const ALLOWED_RATINGS = new Set(["easy", "okay", "hard"]);

function readJsonBody(req: IncomingMessage, maxBytes = 6 * 1024 * 1024): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error("PAYLOAD_TOO_LARGE"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        const parsed = text ? JSON.parse(text) : {};
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          reject(new Error("INVALID_JSON"));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new Error("INVALID_JSON"));
      }
    });
    req.on("error", reject);
  });
}

function clientIp(req: IncomingMessage): string {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) {
    return fwd.split(",")[0]?.trim() || "local";
  }
  return req.socket?.remoteAddress || "local";
}

function sendJson(res: ServerResponse, status: number, data: unknown, noStore = true) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(self), geolocation=(self)");
  if (noStore) res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(data));
}

function enforceAiLimit(req: IncomingMessage, res: ServerResponse, bucket: string, maxPerMin: number): boolean {
  const ip = clientIp(req);
  const { allowed, retryAfterSec } = checkRateLimit(`${bucket}:${ip}`, maxPerMin, 60_000);
  if (!allowed) {
    res.setHeader("Retry-After", String(retryAfterSec));
    sendJson(res, 429, {
      error: "Too many requests — please wait a moment and try again.",
      retryAfterSec,
    });
    return false;
  }
  return true;
}

export function createApiMiddleware() {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = req.url ?? "";
    if (!url.startsWith("/api/")) {
      next();
      return;
    }

    const parsed = new URL(url, "http://localhost");
    try {
      if (req.method === "GET" && parsed.pathname === "/api/health") {
        sendJson(res, 200, { ok: true, uptimeSec: Math.round(process.uptime()), ts: new Date().toISOString() }, true);
        return;
      }

      if (req.method === "GET" && parsed.pathname === "/api/status") {
        sendJson(res, 200, getApiStatus(), true);
        return;
      }

      if (req.method === "GET" && parsed.pathname === "/api/analytics") {
        sendJson(res, 200, getAnalytics(), true);
        return;
      }

      if (req.method === "GET" && parsed.pathname === "/api/voices") {
        const lang = (parsed.searchParams.get("lang") ?? undefined) as "mr" | "hi" | "en" | undefined;
        const result = await handleListVoices(lang);
        sendJson(res, 200, result, false);
        return;
      }

      if (req.method === "POST" && parsed.pathname === "/api/search-place") {
        if (!enforceAiLimit(req, res, "search-place", 30)) return;
        const body = await readJsonBody(req, 8 * 1024);
        const result = await handleSearchPlace(body as never);
        sendJson(res, 200, result, true);
        return;
      }

      if (req.method === "POST" && parsed.pathname === "/api/locate") {
        if (!enforceAiLimit(req, res, "locate", 30)) return;
        const body = await readJsonBody(req, 8 * 1024);
        const result = await handleLocate(body as never);
        sendJson(res, result.ok ? 200 : 400, result, true);
        return;
      }

      if (req.method === "POST" && parsed.pathname === "/api/tts") {
        if (!enforceAiLimit(req, res, "tts", 40)) return;
        const body = await readJsonBody(req, 64 * 1024);
        const result = await handleTts(body as never);
        sendJson(res, 200, result, true);
        return;
      }

      if (req.method === "POST" && parsed.pathname === "/api/understand") {
        if (!enforceAiLimit(req, res, "understand", 25)) return;
        const body = await readJsonBody(req, 8 * 1024 * 1024);
        const result = await handleUnderstand(body as never);
        sendJson(res, 200, result, true);
        return;
      }

      if (req.method === "POST" && parsed.pathname === "/api/check-bus") {
        if (!enforceAiLimit(req, res, "check-bus", 20)) return;
        const body = await readJsonBody(req, 6 * 1024 * 1024);
        const result = await handleCheckBus(body as never);
        sendJson(res, 200, result, true);
        return;
      }

      if (req.method === "POST" && parsed.pathname === "/api/live-token") {
        if (!enforceAiLimit(req, res, "live-token", 10)) return;
        const body = await readJsonBody(req, 16 * 1024);
        const result = await handleLiveToken(body as never);
        sendJson(res, 200, result, true);
        return;
      }

      if (req.method === "GET" && parsed.pathname === "/api/reports") {
        sendJson(res, 200, { reports: getReports() }, true);
        return;
      }

      if (req.method === "POST" && parsed.pathname === "/api/reports") {
        const body = await readJsonBody(req, 32 * 1024);
        const kind = String(body.kind ?? "");
        const stopId = String(body.stopId ?? "").trim();
        const note = String(body.note ?? "").trim().slice(0, 240);
        if (!ALLOWED_BARRIER_KINDS.has(kind) || !stopId) {
          sendJson(res, 400, { error: "Invalid barrier report payload" });
          return;
        }
        const id = typeof body.id === "string" && body.id.trim() ? body.id.trim().slice(0, 80) : crypto.randomUUID();
        const result = addReport({
          id,
          stopId,
          kind: kind as never,
          note: note || kind,
          createdAt: typeof body.createdAt === "string" ? body.createdAt : new Date().toISOString(),
          isSample: false,
          syncStatus: "synced",
        });
        sendJson(res, result.duplicate ? 200 : 201, result);
        return;
      }

      if (req.method === "POST" && parsed.pathname === "/api/feedback") {
        const body = await readJsonBody(req, 16 * 1024);
        const rating = String(body.rating ?? "");
        if (!ALLOWED_RATINGS.has(rating)) {
          sendJson(res, 400, { error: "Rating must be easy, okay, or hard" });
          return;
        }
        const id = typeof body.id === "string" && body.id.trim() ? body.id.trim().slice(0, 80) : crypto.randomUUID();
        const result = addFeedback({
          id,
          stopId: String(body.stopId ?? "unknown").slice(0, 80),
          rating: rating as "easy" | "okay" | "hard",
          profile: String(body.profile ?? "student").slice(0, 40),
          createdAt: new Date().toISOString(),
        });
        sendJson(res, 201, result);
        return;
      }

      if (req.method === "POST" && parsed.pathname === "/api/share") {
        const body = await readJsonBody(req, 16 * 1024);
        const entry = createShareEntry({
          routeSummary: String(body.routeSummary ?? "Planned trip").slice(0, 120),
          destinationName: String(body.destinationName ?? "Destination").slice(0, 120),
          currentStep: String(body.currentStep ?? "Preparing trip").slice(0, 240),
          arrived: Boolean(body.arrived),
        });
        sendJson(res, 201, entry);
        return;
      }

      if (req.method === "PATCH" && parsed.pathname === "/api/share") {
        const body = await readJsonBody(req, 16 * 1024);
        const token = String(body.token ?? "").trim();
        if (!token) {
          sendJson(res, 400, { error: "Missing share token" });
          return;
        }
        const updated = patchShareEntry(token, {
          ...(body.currentStep !== undefined ? { currentStep: String(body.currentStep).slice(0, 240) } : {}),
          ...(body.arrived !== undefined ? { arrived: Boolean(body.arrived) } : {}),
          ...(body.routeSummary !== undefined ? { routeSummary: String(body.routeSummary).slice(0, 120) } : {}),
        });
        if (!updated) {
          sendJson(res, 404, { error: "Share link not found or expired" });
          return;
        }
        sendJson(res, 200, updated);
        return;
      }

      if (req.method === "GET" && parsed.pathname === "/api/share") {
        const token = parsed.searchParams.get("token") ?? "";
        const entry = getShareEntry(token);
        if (!entry) {
          sendJson(res, 404, { error: "Share link not found or expired" });
          return;
        }
        sendJson(res, 200, entry);
        return;
      }

      if (req.method === "POST" && parsed.pathname === "/api/group") {
        const body = await readJsonBody(req, 16 * 1024);
        sendJson(res, 201, await handleCreateGroup(body as never));
        return;
      }

      if (req.method === "POST" && parsed.pathname === "/api/group/join") {
        const body = await readJsonBody(req, 16 * 1024);
        const room = await handleJoinGroup(body as never);
        if (!room) {
          sendJson(res, 404, { error: "Group code not found or expired" });
          return;
        }
        sendJson(res, 200, room);
        return;
      }

      if (req.method === "POST" && parsed.pathname === "/api/group/location") {
        const body = await readJsonBody(req, 16 * 1024);
        const room = await handleUpdateGroupLocation(body as never);
        if (!room) {
          sendJson(res, 404, { error: "Group or member not found" });
          return;
        }
        sendJson(res, 200, room);
        return;
      }

      if (req.method === "POST" && parsed.pathname === "/api/group/destination") {
        const body = await readJsonBody(req, 16 * 1024);
        const room = await handleUpdateGroupDestination(body as never);
        if (!room) {
          sendJson(res, 404, { error: "Group not found or invalid destination" });
          return;
        }
        sendJson(res, 200, room);
        return;
      }

      if (req.method === "POST" && parsed.pathname === "/api/group/leave") {
        const body = await readJsonBody(req, 16 * 1024);
        const room = await handleLeaveGroup(body as never);
        sendJson(res, 200, room ?? { ok: true });
        return;
      }

      if (req.method === "GET" && parsed.pathname === "/api/group") {
        const code = parsed.searchParams.get("code") ?? "";
        const room = await handleGetGroup(code);
        if (!room) {
          sendJson(res, 404, { error: "Group code not found or expired" });
          return;
        }
        sendJson(res, 200, room);
        return;
      }

      sendJson(res, 404, { error: "API route not found" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Server error";
      if (msg === "PAYLOAD_TOO_LARGE") {
        sendJson(res, 413, { error: "Request body too large" });
        return;
      }
      if (msg === "INVALID_JSON") {
        sendJson(res, 400, { error: "Invalid JSON payload" });
        return;
      }
      sendJson(res, 500, { error: msg });
    }
  };
}
