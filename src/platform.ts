import { SaveData } from './types';

const STORAGE_KEY = 'jungle_rush_save_v1';

export const DEFAULT_SAVE: SaveData = {
  schemaVersion: 1,
  bestDistance: 0,
  totalCoins: 0,
  settings: {
    musicVolume: 0.55,
    sfxVolume: 0.85,
    muted: false,
  },
};

const memoryFallback = new Map<string, string>();

function sanitizeSave(raw: unknown): SaveData {
  if (!raw || typeof raw !== 'object') {
    return structuredClone(DEFAULT_SAVE);
  }
  const obj = raw as Record<string, unknown>;
  const rawSettings =
    obj.settings && typeof obj.settings === 'object'
      ? (obj.settings as Record<string, unknown>)
      : {};

  const clamp01 = (v: unknown, fallback: number): number => {
    const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    return Math.max(0, Math.min(1, n));
  };

  return {
    schemaVersion: 1,
    bestDistance:
      typeof obj.bestDistance === 'number' && Number.isFinite(obj.bestDistance) && obj.bestDistance >= 0
        ? Math.floor(obj.bestDistance)
        : DEFAULT_SAVE.bestDistance,
    totalCoins:
      typeof obj.totalCoins === 'number' && Number.isFinite(obj.totalCoins) && obj.totalCoins >= 0
        ? Math.floor(obj.totalCoins)
        : DEFAULT_SAVE.totalCoins,
    settings: {
      musicVolume: clamp01(rawSettings.musicVolume, DEFAULT_SAVE.settings.musicVolume),
      sfxVolume: clamp01(rawSettings.sfxVolume, DEFAULT_SAVE.settings.sfxVolume),
      muted: typeof rawSettings.muted === 'boolean' ? rawSettings.muted : DEFAULT_SAVE.settings.muted,
    },
  };
}

function readLocalFallback(): unknown {
  try {
    const s = window.localStorage.getItem(STORAGE_KEY);
    if (s) return JSON.parse(s);
  } catch {
    // Sandboxed iframe — use in-memory fallback
  }
  const mem = memoryFallback.get(STORAGE_KEY);
  return mem ? JSON.parse(mem) : null;
}

function writeLocalFallback(data: SaveData): void {
  const serialized = JSON.stringify(data);
  memoryFallback.set(STORAGE_KEY, serialized);
  try {
    window.localStorage.setItem(STORAGE_KEY, serialized);
  } catch {
    // Sandboxed iframe — ignore SecurityError
  }
}

export async function loadSaveData(): Promise<SaveData> {
  const storage = window.pillowfort?.storage;
  if (storage) {
    try {
      const result = await Promise.race([
        storage.get<SaveData>(STORAGE_KEY, undefined),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 600)),
      ]);
      if (result) {
        return sanitizeSave(result);
      }
    } catch {
      // Fall through to local/default
    }
  }
  return sanitizeSave(readLocalFallback());
}

export function persistSaveData(data: SaveData): void {
  const clean = sanitizeSave(data);
  const storage = window.pillowfort?.storage;
  if (storage) {
    storage.set(STORAGE_KEY, clean).catch(() => {});
  } else {
    writeLocalFallback(clean);
  }
}

export function registerAutoSave(getSnapshot: () => SaveData): () => void {
  const storage = window.pillowfort?.storage;
  if (storage?.onAutoSave) {
    return storage.onAutoSave(() => ({ [STORAGE_KEY]: sanitizeSave(getSnapshot()) }), {
      intervalMs: 10000,
    });
  }
  return () => {};
}
