import { sanitizeSettings, sanitizeSubscriptions } from './storage.js';

export const SYNC_META_KEY = 'sb_sync_meta';
export const SYNC_CHUNK_PREFIX = 'sb_sync_';
const MAX_CHUNK_BYTES = 7200; // Safe margin below Chrome's 8,192-byte per-item quota
const MAX_TOTAL_SYNC_BYTES = 95000; // Safe margin below Chrome's 102,400-byte sync quota

/**
 * Encodes portable settings and lightweight subscription metadata into UTF-8
 * bounded chunks suitable for chrome.storage.sync.
 */
export function encodeSyncChunks(settings, subscriptions = []) {
  const cleanSettings = sanitizeSettings(settings);
  const compactSubs = sanitizeSubscriptions(subscriptions).map((sub) => ({
    id: sub.id,
    name: sub.name,
    url: sub.url,
    enabled: sub.enabled,
  }));

  const rawJson = JSON.stringify({
    version: 1,
    updatedAt: new Date().toISOString(),
    settings: cleanSettings,
    subscriptions: compactSubs,
  });

  const encoder = new TextEncoder();
  const totalBytes = encoder.encode(rawJson).length;
  if (totalBytes > MAX_TOTAL_SYNC_BYTES) {
    throw new Error(`Sync payload too large (${totalBytes} bytes > ${MAX_TOTAL_SYNC_BYTES})`);
  }

  const chunks = [];
  let current = '';
  let currentBytes = 0;

  for (const ch of rawJson) {
    const chBytes = encoder.encode(ch).length;
    if (currentBytes + chBytes > MAX_CHUNK_BYTES) {
      chunks.push(current);
      current = ch;
      currentBytes = chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current) chunks.push(current);

  const items = {
    [SYNC_META_KEY]: {
      version: 1,
      chunks: chunks.length,
      bytes: totalBytes,
      updatedAt: new Date().toISOString(),
    },
  };

  chunks.forEach((data, idx) => {
    items[`${SYNC_CHUNK_PREFIX}${idx}`] = data;
  });

  return items;
}

/**
 * Reassembles sync chunks into validated settings + subscription descriptors.
 */
export function decodeSyncChunks(storedMap) {
  const meta = storedMap?.[SYNC_META_KEY];
  if (!meta || typeof meta.chunks !== 'number' || meta.chunks < 1) {
    return null;
  }

  let jsonText = '';
  for (let i = 0; i < meta.chunks; i += 1) {
    const piece = storedMap[`${SYNC_CHUNK_PREFIX}${i}`];
    if (typeof piece !== 'string') {
      throw new Error(`Corrupted Chrome sync data (missing chunk ${i})`);
    }
    jsonText += piece;
  }

  const parsed = JSON.parse(jsonText);
  return {
    meta,
    settings: sanitizeSettings(parsed.settings),
    subscriptions: sanitizeSubscriptions(parsed.subscriptions || []),
  };
}

export async function pushToChromeSync(settings, subscriptions = []) {
  if (!chrome.storage?.sync) {
    throw new Error('chrome.storage.sync is unavailable');
  }
  const items = encodeSyncChunks(settings, subscriptions);
  const existing = await chrome.storage.sync.get(null);
  const staleKeys = Object.keys(existing).filter(
    (k) => k.startsWith(SYNC_CHUNK_PREFIX) && !(k in items),
  );
  if (staleKeys.length > 0) {
    await chrome.storage.sync.remove(staleKeys);
  }
  await chrome.storage.sync.set(items);
  return items[SYNC_META_KEY];
}

export async function pullFromChromeSync() {
  if (!chrome.storage?.sync) {
    throw new Error('chrome.storage.sync is unavailable');
  }
  const all = await chrome.storage.sync.get(null);
  const decoded = decodeSyncChunks(all);
  if (!decoded) {
    throw new Error('No Shadow Blocker backup found in Chrome Sync');
  }
  return decoded;
}

export async function getChromeSyncMeta() {
  if (!chrome.storage?.sync) return null;
  const res = await chrome.storage.sync.get(SYNC_META_KEY);
  return res?.[SYNC_META_KEY] ?? null;
}
