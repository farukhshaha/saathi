import { getStore } from "@netlify/blobs";
import fs from "node:fs";
import path from "node:path";

export type GroupRole = "traveler" | "monitor";

export interface GroupMember {
  id: string;
  name: string;
  role: GroupRole;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  status: string;
  updatedAt: string;
}

export interface GroupMeta {
  code: string;
  name: string;
  destinationName: string;
  destinationLat: number | null;
  destinationLng: number | null;
  destinationUpdatedBy: string;
  destinationUpdatedAt: string;
  createdAt: string;
  expiresAt: string;
}

export interface GroupRoom extends Omit<GroupMeta, "createdAt" | "expiresAt"> {
  members: Record<string, GroupMember>;
  createdAt: string;
  expiresAt: string;
}

const GROUP_TTL_MS = 24 * 60 * 60 * 1000;
const STORE_NAME = "saathi-groups-v1";
const LOCAL_FILE = path.resolve(process.cwd(), "server", "data", "groups.json");

interface LocalGroupsFile {
  metas: Record<string, GroupMeta>;
  members: Record<string, Record<string, GroupMember>>;
}

export function normalizeGroupCode(raw: string): string {
  return String(raw ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .trim();
}

function shouldUseNetlifyBlobs(): boolean {
  return Boolean(
    process.env.NETLIFY ||
      process.env.NETLIFY_BLOBS_CONTEXT ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      (globalThis as { netlifyBlobsContext?: unknown }).netlifyBlobsContext ||
      process.env.CONTEXT === "production" ||
      process.env.CONTEXT === "deploy-preview" ||
      process.env.CONTEXT === "branch-deploy"
  );
}

let cachedBlobStore: ReturnType<typeof getStore> | null = null;
let blobStoreFailed = false;

function tryGetBlobStore() {
  if (blobStoreFailed || !shouldUseNetlifyBlobs()) return null;
  if (cachedBlobStore) return cachedBlobStore;
  try {
    cachedBlobStore = getStore({ name: STORE_NAME, consistency: "strong" });
    return cachedBlobStore;
  } catch (err) {
    console.warn("[saathi-groupDb] Netlify Blobs unavailable, using local file:", err);
    blobStoreFailed = true;
    return null;
  }
}

export function getGroupStorageBackend(): "netlify-blobs" | "local-file" {
  return tryGetBlobStore() ? "netlify-blobs" : "local-file";
}

function metaKey(code: string) {
  return `group/${code}/meta`;
}

function memberPrefix(code: string) {
  return `group/${code}/member/`;
}

function memberKey(code: string, memberId: string) {
  return `group/${code}/member/${memberId}`;
}

function isExpired(meta: GroupMeta | null): boolean {
  if (!meta) return true;
  return new Date(meta.expiresAt).getTime() < Date.now();
}

// Local file storage (used during `npm run dev` / standalone Node server)
let localState: LocalGroupsFile | null = null;

function loadLocal(): LocalGroupsFile {
  if (localState) return localState;
  try {
    if (fs.existsSync(LOCAL_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_FILE, "utf8")) as Partial<LocalGroupsFile>;
      localState = {
        metas: parsed.metas && typeof parsed.metas === "object" ? parsed.metas : {},
        members: parsed.members && typeof parsed.members === "object" ? parsed.members : {},
      };
      return localState;
    }
  } catch {
    // reseed
  }
  localState = { metas: {}, members: {} };
  return localState;
}

function saveLocal() {
  if (!localState) return;
  try {
    fs.mkdirSync(path.dirname(LOCAL_FILE), { recursive: true });
    const tmp = `${LOCAL_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(localState, null, 2), "utf8");
    fs.renameSync(tmp, LOCAL_FILE);
  } catch (err) {
    console.warn("[saathi-groupDb] Local save failed:", err);
  }
}

function assembleRoom(meta: GroupMeta, memberList: GroupMember[]): GroupRoom {
  const members: Record<string, GroupMember> = {};
  for (const m of memberList) {
    if (m && m.id) members[m.id] = m;
  }
  return { ...meta, members };
}

async function readRoomFromBlobs(
  store: ReturnType<typeof getStore>,
  code: string
): Promise<GroupRoom | null> {
  const meta = (await store.get(metaKey(code), {
    type: "json",
    consistency: "strong",
  })) as GroupMeta | null;
  if (!meta || isExpired(meta)) return null;

  const { blobs } = await store.list({ prefix: memberPrefix(code) });
  const members = await Promise.all(
    blobs.map(async (b) => {
      try {
        return (await store.get(b.key, {
          type: "json",
          consistency: "strong",
        })) as GroupMember | null;
      } catch {
        return null;
      }
    })
  );
  return assembleRoom(
    meta,
    members.filter((m): m is GroupMember => m !== null)
  );
}

export async function createGroupRoomDb(args: {
  code: string;
  name: string;
  destinationName: string;
  destinationLat: number | null;
  destinationLng: number | null;
  creator: GroupMember;
}): Promise<GroupRoom> {
  const code = normalizeGroupCode(args.code);
  const now = new Date();
  const meta: GroupMeta = {
    code,
    name: args.name,
    destinationName: args.destinationName,
    destinationLat: args.destinationLat,
    destinationLng: args.destinationLng,
    destinationUpdatedBy: args.creator.name,
    destinationUpdatedAt: now.toISOString(),
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + GROUP_TTL_MS).toISOString(),
  };

  const store = tryGetBlobStore();
  if (store) {
    await Promise.all([
      store.setJSON(metaKey(code), meta),
      store.setJSON(memberKey(code, args.creator.id), args.creator),
    ]);
    return assembleRoom(meta, [args.creator]);
  }

  const s = loadLocal();
  s.metas[code] = meta;
  s.members[code] = { [args.creator.id]: args.creator };
  saveLocal();
  return assembleRoom(meta, [args.creator]);
}

export async function getGroupRoomDb(rawCode: string): Promise<GroupRoom | null> {
  const code = normalizeGroupCode(rawCode);
  if (!code) return null;

  const store = tryGetBlobStore();
  if (store) {
    return readRoomFromBlobs(store, code);
  }

  const s = loadLocal();
  const meta = s.metas[code] ?? null;
  if (!meta || isExpired(meta)) return null;
  const membersMap = s.members[code] ?? {};
  return assembleRoom(meta, Object.values(membersMap));
}

export async function joinGroupRoomDb(
  rawCode: string,
  member: GroupMember
): Promise<GroupRoom | null> {
  const code = normalizeGroupCode(rawCode);
  if (!code) return null;

  const store = tryGetBlobStore();
  if (store) {
    const meta = (await store.get(metaKey(code), {
      type: "json",
      consistency: "strong",
    })) as GroupMeta | null;
    if (!meta || isExpired(meta)) return null;
    // Write ONLY this member's blob — never conflicts with other members updating GPS!
    await store.setJSON(memberKey(code, member.id), member);
    return readRoomFromBlobs(store, code);
  }

  const s = loadLocal();
  const meta = s.metas[code] ?? null;
  if (!meta || isExpired(meta)) return null;
  const map = (s.members[code] ??= {});
  map[member.id] = member;
  saveLocal();
  return assembleRoom(meta, Object.values(map));
}

export async function updateGroupMemberLocationDb(
  rawCode: string,
  memberId: string,
  patch: {
    lat: number | null;
    lng: number | null;
    accuracy?: number | null;
    status?: string;
    memberName?: string;
    role?: GroupRole;
  }
): Promise<GroupRoom | null> {
  const code = normalizeGroupCode(rawCode);
  if (!code || !memberId) return null;

  const store = tryGetBlobStore();
  if (store) {
    const meta = (await store.get(metaKey(code), {
      type: "json",
      consistency: "strong",
    })) as GroupMeta | null;
    if (!meta || isExpired(meta)) return null;

    const existing = (await store.get(memberKey(code, memberId), {
      type: "json",
      consistency: "strong",
    })) as GroupMember | null;

    if (!existing && !patch.memberName) return null;

    const updated: GroupMember = {
      id: memberId,
      name: existing?.name || patch.memberName || "Traveler",
      role: existing?.role || patch.role || "traveler",
      lat: patch.lat,
      lng: patch.lng,
      accuracy: patch.accuracy !== undefined ? patch.accuracy : existing?.accuracy ?? null,
      status: patch.status !== undefined ? patch.status : existing?.status ?? "On the way",
      updatedAt: new Date().toISOString(),
    };
    await store.setJSON(memberKey(code, memberId), updated);
    return readRoomFromBlobs(store, code);
  }

  const s = loadLocal();
  const meta = s.metas[code] ?? null;
  if (!meta || isExpired(meta)) return null;
  const map = (s.members[code] ??= {});
  const existing = map[memberId];
  if (!existing && !patch.memberName) return null;

  map[memberId] = {
    id: memberId,
    name: existing?.name || patch.memberName || "Traveler",
    role: existing?.role || patch.role || "traveler",
    lat: patch.lat,
    lng: patch.lng,
    accuracy: patch.accuracy !== undefined ? patch.accuracy : existing?.accuracy ?? null,
    status: patch.status !== undefined ? patch.status : existing?.status ?? "On the way",
    updatedAt: new Date().toISOString(),
  };
  saveLocal();
  return assembleRoom(meta, Object.values(map));
}

export async function updateGroupDestinationDb(
  rawCode: string,
  patch: {
    destinationName: string;
    destinationLat: number | null;
    destinationLng: number | null;
    updatedBy: string;
  }
): Promise<GroupRoom | null> {
  const code = normalizeGroupCode(rawCode);
  if (!code) return null;

  const store = tryGetBlobStore();
  if (store) {
    const meta = (await store.get(metaKey(code), {
      type: "json",
      consistency: "strong",
    })) as GroupMeta | null;
    if (!meta || isExpired(meta)) return null;

    const updatedMeta: GroupMeta = {
      ...meta,
      destinationName: patch.destinationName,
      destinationLat: patch.destinationLat,
      destinationLng: patch.destinationLng,
      destinationUpdatedBy: patch.updatedBy,
      destinationUpdatedAt: new Date().toISOString(),
    };
    await store.setJSON(metaKey(code), updatedMeta);
    return readRoomFromBlobs(store, code);
  }

  const s = loadLocal();
  const meta = s.metas[code] ?? null;
  if (!meta || isExpired(meta)) return null;
  const updatedMeta: GroupMeta = {
    ...meta,
    destinationName: patch.destinationName,
    destinationLat: patch.destinationLat,
    destinationLng: patch.destinationLng,
    destinationUpdatedBy: patch.updatedBy,
    destinationUpdatedAt: new Date().toISOString(),
  };
  s.metas[code] = updatedMeta;
  saveLocal();
  return assembleRoom(updatedMeta, Object.values(s.members[code] ?? {}));
}

export async function leaveGroupRoomDb(rawCode: string, memberId: string): Promise<GroupRoom | null> {
  const code = normalizeGroupCode(rawCode);
  if (!code || !memberId) return null;

  const store = tryGetBlobStore();
  if (store) {
    await store.delete(memberKey(code, memberId));
    return readRoomFromBlobs(store, code);
  }

  const s = loadLocal();
  const meta = s.metas[code] ?? null;
  if (!meta || isExpired(meta)) return null;
  const map = s.members[code];
  if (map) {
    delete map[memberId];
    saveLocal();
  }
  return assembleRoom(meta, Object.values(map ?? {}));
}
