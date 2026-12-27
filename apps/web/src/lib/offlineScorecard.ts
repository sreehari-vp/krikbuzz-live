import type { MatchDetail } from "@krikbuzz/shared";

const DB_NAME = "krikbuzz-offline-v1";
const STORE_NAME = "scorecards";
const MAX_ENTRIES = 10;

export interface CachedScorecardSnapshot {
  matchId: string;
  savedAt: string;
  match: MatchDetail;
}

const memoryFallback = new Map<string, CachedScorecardSnapshot>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "matchId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB unavailable"));
  });
}

/**
 * Persists only public MatchDetail scorecards (never tokens, emails, or auth responses).
 */
export async function saveOfflineScorecard(match: MatchDetail): Promise<void> {
  const entry: CachedScorecardSnapshot = {
    matchId: match.id,
    savedAt: new Date().toISOString(),
    match,
  };
  memoryFallback.set(match.id, entry);
  if (memoryFallback.size > MAX_ENTRIES) {
    const oldest = memoryFallback.keys().next().value;
    if (oldest !== undefined) memoryFallback.delete(oldest);
  }
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Write failed"));
    });
    db.close();
  } catch {
    // Non-fatal: keep in-memory fallback only.
  }
}

export async function loadOfflineScorecard(
  matchId: string,
): Promise<CachedScorecardSnapshot | null> {
  if (hasIndexedDb()) {
    try {
      const db = await openDb();
      const result = await new Promise<CachedScorecardSnapshot | undefined>(
        (resolve, reject) => {
          const tx = db.transaction(STORE_NAME, "readonly");
          const req = tx.objectStore(STORE_NAME).get(matchId);
          req.onsuccess = () =>
            resolve(req.result as CachedScorecardSnapshot | undefined);
          req.onerror = () => reject(req.error ?? new Error("Read failed"));
        },
      );
      db.close();
      if (result) return result;
    } catch {
      /* fall back to memory */
    }
  }
  return memoryFallback.get(matchId) ?? null;
}

export function clearMemoryOfflineCache(): void {
  memoryFallback.clear();
}
