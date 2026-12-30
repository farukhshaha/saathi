import fs from "node:fs";
import path from "node:path";
import { SAMPLE_BARRIERS } from "../src/data";
import type { BarrierReport } from "../src/types/transit";

export interface ShareRecord {
  token: string;
  routeSummary: string;
  destinationName: string;
  currentStep: string;
  arrived: boolean;
  updatedAt: string;
  expiresAt: string;
}

export interface FeedbackRecord {
  id: string;
  stopId: string;
  rating: "easy" | "okay" | "hard";
  profile: string;
  createdAt: string;
}

interface PersistedState {
  version: number;
  reports: BarrierReport[];
  feedback: FeedbackRecord[];
  shares: Record<string, ShareRecord>;
}

const DATA_DIR =
  process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME
    ? path.join("/tmp", "saathi-data")
    : path.resolve(process.cwd(), "server", "data");
const STORE_PATH = path.join(DATA_DIR, "store.json");
const SHARE_TTL_MS = 24 * 60 * 60 * 1000;

let state: PersistedState | null = null;

function ensureLoaded(): PersistedState {
  if (state) return state;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = JSON.parse(fs.readFileSync(STORE_PATH, "utf8")) as Partial<PersistedState>;
      state = {
        version: 1,
        reports: Array.isArray(raw.reports) ? raw.reports : [...SAMPLE_BARRIERS],
        feedback: Array.isArray(raw.feedback) ? raw.feedback : [],
        shares: raw.shares && typeof raw.shares === "object" ? raw.shares : {},
      };
      pruneExpiredShares(state);
      return state;
    }
  } catch (err) {
    console.warn("[saathi-store] Failed to load store.json, reseeding:", err);
  }
  state = {
    version: 1,
    reports: [...SAMPLE_BARRIERS],
    feedback: [],
    shares: {},
  };
  persist();
  return state;
}

function pruneExpiredShares(s: PersistedState) {
  const now = Date.now();
  for (const [k, v] of Object.entries(s.shares)) {
    if (new Date(v.expiresAt).getTime() < now) {
      delete s.shares[k];
    }
  }
}

function persist() {
  if (!state) return;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmp, STORE_PATH);
  } catch (err) {
    console.warn("[saathi-store] Failed to persist store.json:", err);
  }
}

export function listReports(): BarrierReport[] {
  return ensureLoaded().reports;
}

export function upsertReport(report: BarrierReport): { ok: true; duplicate: boolean; id: string } {
  const s = ensureLoaded();
  if (s.reports.some((r) => r.id === report.id)) {
    return { ok: true, duplicate: true, id: report.id };
  }
  s.reports.unshift({ ...report, syncStatus: "synced", isSample: false });
  if (s.reports.length > 500) s.reports = s.reports.slice(0, 500);
  persist();
  return { ok: true, duplicate: false, id: report.id };
}

export function recordFeedback(entry: FeedbackRecord): { ok: true; id: string } {
  const s = ensureLoaded();
  if (!s.feedback.some((f) => f.id === entry.id)) {
    s.feedback.unshift(entry);
    if (s.feedback.length > 1000) s.feedback = s.feedback.slice(0, 1000);
    persist();
  }
  return { ok: true, id: entry.id };
}

export function createShareRecord(
  token: string,
  data: { routeSummary: string; destinationName: string; currentStep: string; arrived: boolean }
): ShareRecord {
  const s = ensureLoaded();
  pruneExpiredShares(s);
  const now = new Date();
  const rec: ShareRecord = {
    token,
    ...data,
    updatedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + SHARE_TTL_MS).toISOString(),
  };
  s.shares[token] = rec;
  persist();
  return rec;
}

export function updateShareRecord(
  token: string,
  patch: Partial<Pick<ShareRecord, "currentStep" | "arrived" | "routeSummary">>
): ShareRecord | null {
  const s = ensureLoaded();
  pruneExpiredShares(s);
  const existing = s.shares[token];
  if (!existing) return null;
  const updated: ShareRecord = {
    ...existing,
    ...(patch.currentStep !== undefined ? { currentStep: patch.currentStep } : {}),
    ...(patch.arrived !== undefined ? { arrived: patch.arrived } : {}),
    ...(patch.routeSummary !== undefined ? { routeSummary: patch.routeSummary } : {}),
    updatedAt: new Date().toISOString(),
  };
  s.shares[token] = updated;
  persist();
  return updated;
}

export function getShareRecord(token: string): ShareRecord | null {
  const s = ensureLoaded();
  pruneExpiredShares(s);
  return s.shares[token] ?? null;
}

export function getAnalyticsSummary() {
  const s = ensureLoaded();
  const byStop: Record<
    string,
    { total: number; sampleCount: number; liveCount: number; kinds: Record<string, number> }
  > = {};
  for (const r of s.reports) {
    const bucket = (byStop[r.stopId] ??= {
      total: 0,
      sampleCount: 0,
      liveCount: 0,
      kinds: {},
    });
    bucket.total++;
    if (r.isSample) bucket.sampleCount++;
    else bucket.liveCount++;
    bucket.kinds[r.kind] = (bucket.kinds[r.kind] ?? 0) + 1;
  }

  const ratings = { easy: 0, okay: 0, hard: 0 };
  for (const f of s.feedback) {
    ratings[f.rating]++;
  }

  return {
    totalReports: s.reports.length,
    sampleReports: s.reports.filter((r) => r.isSample).length,
    liveReports: s.reports.filter((r) => !r.isSample).length,
    byStop,
    ratings,
    activeShareCount: Object.keys(s.shares).length,
  };
}
