import type { BarrierReport, SavedTrip, UserPrefs } from "../types/transit";

const DB_NAME = "saathi-offline-db";
const DB_VERSION = 2;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("trips")) {
        db.createObjectStore("trips", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("outbox")) {
        db.createObjectStore("outbox", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("kv")) {
        db.createObjectStore("kv");
      }
      if (!db.objectStoreNames.contains("ttsCache")) {
        db.createObjectStore("ttsCache", { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const DEFAULT_PREFS: UserPrefs = {
  lang: "mr",
  profile: "student",
  textSize: "normal",
  highContrast: false,
  maxWalkMeters: 500,
  voiceEnabled: true,
  preferredVoice: "mr-in-assistant-1",
  originStopId: "stop-cbs",
  familyPhone: "",
};

export async function getCachedAudio(
  key: string
): Promise<{ audioBase64: string; mimeType: string } | null> {
  try {
    const db = await openDb();
    return new Promise((resolve) => {
      const tx = db.transaction("ttsCache", "readonly");
      const req = tx.objectStore("ttsCache").get(key);
      req.onsuccess = () => {
        const val = req.result as { audioBase64: string; mimeType: string } | undefined;
        resolve(val ?? null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function setCachedAudio(
  key: string,
  audioBase64: string,
  mimeType: string
): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction("ttsCache", "readwrite");
    tx.objectStore("ttsCache").put({ key, audioBase64, mimeType, savedAt: Date.now() });
  } catch {
    // ignore quota errors
  }
}

export async function countCachedAudio(): Promise<number> {
  try {
    const db = await openDb();
    return new Promise((resolve) => {
      const tx = db.transaction("ttsCache", "readonly");
      const req = tx.objectStore("ttsCache").count();
      req.onsuccess = () => resolve(req.result ?? 0);
      req.onerror = () => resolve(0);
    });
  } catch {
    return 0;
  }
}

export async function clearAudioCache(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction("ttsCache", "readwrite");
      tx.objectStore("ttsCache").clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

export function loadPrefs(): UserPrefs {
  try {
    const raw = localStorage.getItem("saathi-prefs");
    if (!raw) return DEFAULT_PREFS;
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(prefs: UserPrefs): void {
  try {
    localStorage.setItem("saathi-prefs", JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors on prefs
  }
}

export async function saveTripOffline(trip: SavedTrip): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("trips", "readwrite");
    tx.objectStore("trips").put(trip);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listSavedTrips(): Promise<SavedTrip[]> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("trips", "readonly");
      const req = tx.objectStore("trips").getAll();
      req.onsuccess = () => {
        const list = (req.result as SavedTrip[]) ?? [];
        list.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function deleteSavedTrip(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("trips", "readwrite");
    tx.objectStore("trips").delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function queueBarrierReport(report: BarrierReport): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("outbox", "readwrite");
    tx.objectStore("outbox").put(report);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listQueuedReports(): Promise<BarrierReport[]> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("outbox", "readonly");
      const req = tx.objectStore("outbox").getAll();
      req.onsuccess = () => resolve((req.result as BarrierReport[]) ?? []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function removeQueuedReport(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("outbox", "readwrite");
    tx.objectStore("outbox").delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
