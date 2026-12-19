import { DEFAULT_STATS, sanitizeStats } from './storage.js';

export const LOCAL_STATS_KEY = 'shadowBlockerLifetimeStats';

/**
 * Reads cached lifetime ad-blocking statistics from window.localStorage.
 */
export function readLocalLifetimeStats(storage = globalThis.localStorage) {
  try {
    if (!storage) return { ...DEFAULT_STATS, syncedAt: null };
    const raw = storage.getItem(LOCAL_STATS_KEY);
    if (!raw) return { ...DEFAULT_STATS, syncedAt: null };
    const parsed = JSON.parse(raw);
    return {
      ...sanitizeStats(parsed),
      syncedAt: typeof parsed?.syncedAt === 'string' ? parsed.syncedAt : null,
    };
  } catch {
    return { ...DEFAULT_STATS, syncedAt: null };
  }
}

/**
 * Persists lifetime ad-blocking statistics into window.localStorage.
 */
export function writeLocalLifetimeStats(stats, storage = globalThis.localStorage) {
  const payload = {
    ...sanitizeStats(stats),
    syncedAt: new Date().toISOString(),
  };
  try {
    if (storage) {
      storage.setItem(LOCAL_STATS_KEY, JSON.stringify(payload));
    }
  } catch {
    // Ignore storage quota errors
  }
  return payload;
}

/**
 * Resets cached lifetime statistics in window.localStorage.
 */
export function clearLocalLifetimeStats(storage = globalThis.localStorage) {
  return writeLocalLifetimeStats(DEFAULT_STATS, storage);
}
