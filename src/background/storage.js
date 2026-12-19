export const STATIC_RULESET_IDS = ['ads', 'privacy', 'annoyances', 'security', 'redirects'];

export const RULE_PRIORITY = {
  ALLOWLIST: 10000000,
  HOST_MATRIX_ALLOW: 4600000,
  HOST_MATRIX_BLOCK: 4500000,
  SITE_POLICY: 4000000,
  USER_BLOCK: 3000000,
  REDIRECT: 2000000,
  TRACKING_PARAM: 1500000,
  HEADER_HARDENING: 1400000,
  QUICK_FIXES: 600000,
  SUBSCRIPTION: 500000,
};

export const DYNAMIC_ID_BASE = {
  TRACKING_STRIPPER: 1,
  HEADER_TRACKING: 2,
  HEADER_REFERER: 3,
  HEADER_ETAG: 4,
  ALLOWLIST_MAIN: 100,
  ALLOWLIST_INITIATOR: 5000,
  SITE_POLICY: 9000,
  HOST_MATRIX: 9500,
  USER_BLOCK: 10000,
  QUICK_FIXES: 19000,
  SUBSCRIPTION: 20000,
};

export const SITE_POLICY_KEYS = [
  'noCosmetic',
  'noPopups',
  'block3pScripts',
  'block3pFrames',
  'blockRemoteFonts',
  'blockJavascript',
];

export const DEFAULT_FEATURES = {
  stripTrackingParams: true,
  stripTrackingHeaders: true,
  stripThirdPartyReferer: false,
  stripEtagHeaders: false,
  blockWebRtcLeak: false,
  unwrapBounceLinks: true,
  autoUpdateSubscriptions: true,
  autoSyncQuickFixes: true,
  youtubeShield: true,
  youtubeAutoSkip: true,
  unlockCookieScroll: true,
  showBadgeCount: true,
  proceduralCosmetic: true,
  popupBlocker: true,
  blockNotifications: true,
  distractionControl: true,
  blockFloatingVideos: true,
  scriptletsEnabled: true,
  autoSyncChrome: false,
};

export const DEFAULT_SETTINGS = {
  enabledGlobal: true,
  enabledRulesets: {
    ads: true,
    privacy: true,
    annoyances: true,
    security: true,
  },
  features: { ...DEFAULT_FEATURES },
  allowlistedDomains: [],
  sitePolicies: {},
  hostMatrix: {},
  customNetworkRules: [],
  customCosmeticRules: {},
};

export const DEFAULT_STATS = {
  totalBlocked: 0,
  byRuleset: {
    ads: 0,
    privacy: 0,
    annoyances: 0,
    security: 0,
    redirects: 0,
    dynamic: 0,
    popups: 0,
  },
  dailyHistory: {},
  topDomains: {},
};

export function getLocalDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const STORAGE_KEY = 'shadowBlockerSettings';
const SUBSCRIPTIONS_KEY = 'shadowBlockerSubscriptions';
const STATS_KEY = 'shadowBlockerStats';

/**
 * Extracts and normalizes a lowercase hostname from a raw domain or URL input.
 * Returns null if the input cannot produce a valid hostname.
 */
export function normalizeDomain(input) {
  if (typeof input !== 'string') return null;
  let value = input.trim().toLowerCase();
  if (!value) return null;

  if (value.includes('://')) {
    try {
      value = new URL(value).hostname;
    } catch {
      return null;
    }
  } else {
    value = value.replace(/^\|+/, '').split('/')[0].split('?')[0].split('#')[0];
    value = value.replace(/:\d+$/, '').replace(/\^$/, '');
  }

  value = value.replace(/^\.+|\.+$/g, '');
  if (!value || /[\s*<>"'`\\]/.test(value)) return null;
  return value;
}

/**
 * Returns a hostname and its parent domains from most-specific to apex,
 * e.g. "a.b.example.com" -> ["a.b.example.com", "b.example.com", "example.com"].
 */
export function getDomainHierarchy(hostname) {
  const normalized = normalizeDomain(hostname);
  if (!normalized) return [];
  const parts = normalized.split('.');
  if (parts.length === 1) return [normalized];

  const hierarchy = [];
  for (let i = 0; i <= parts.length - 2; i += 1) {
    hierarchy.push(parts.slice(i).join('.'));
  }
  return hierarchy;
}

/**
 * Checks whether a hostname matches any entry in an allowlist (exact or subdomain).
 */
export function isDomainInList(hostname, domainList) {
  if (!hostname || !Array.isArray(domainList) || domainList.length === 0) {
    return false;
  }
  const set = new Set(domainList.map((d) => normalizeDomain(d)).filter(Boolean));
  return getDomainHierarchy(hostname).some((candidate) => set.has(candidate));
}

export function getSitePolicy(hostname, sitePolicies) {
  const merged = {
    noCosmetic: false,
    noPopups: false,
    block3pScripts: false,
    block3pFrames: false,
    blockRemoteFonts: false,
    blockJavascript: false,
  };
  if (!hostname || !sitePolicies || typeof sitePolicies !== 'object') {
    return merged;
  }
  for (const candidate of getDomainHierarchy(hostname)) {
    const entry = sitePolicies[candidate];
    if (!entry || typeof entry !== 'object') continue;
    for (const key of SITE_POLICY_KEYS) {
      if (entry[key] === true) merged[key] = true;
    }
  }
  return merged;
}

export function sanitizeSettings(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const enabledRulesets = {
    ads: input.enabledRulesets?.ads !== false,
    privacy: input.enabledRulesets?.privacy !== false,
    annoyances: input.enabledRulesets?.annoyances !== false,
    security: input.enabledRulesets?.security !== false,
  };

  const features = {
    stripTrackingParams: input.features?.stripTrackingParams !== false,
    stripTrackingHeaders: input.features?.stripTrackingHeaders !== false,
    stripThirdPartyReferer: input.features?.stripThirdPartyReferer === true,
    stripEtagHeaders: input.features?.stripEtagHeaders === true,
    blockWebRtcLeak: input.features?.blockWebRtcLeak === true,
    unwrapBounceLinks: input.features?.unwrapBounceLinks !== false,
    autoUpdateSubscriptions: input.features?.autoUpdateSubscriptions !== false,
    autoSyncQuickFixes: input.features?.autoSyncQuickFixes !== false,
    youtubeShield: input.features?.youtubeShield !== false,
    youtubeAutoSkip: input.features?.youtubeAutoSkip !== false,
    unlockCookieScroll: input.features?.unlockCookieScroll !== false,
    showBadgeCount: input.features?.showBadgeCount !== false,
    proceduralCosmetic: input.features?.proceduralCosmetic !== false,
    popupBlocker: input.features?.popupBlocker !== false,
    blockNotifications: input.features?.blockNotifications !== false,
    distractionControl: input.features?.distractionControl !== false,
    blockFloatingVideos: input.features?.blockFloatingVideos !== false,
    scriptletsEnabled: input.features?.scriptletsEnabled !== false,
    autoSyncChrome: input.features?.autoSyncChrome === true,
  };

  const allowlistedDomains = [...new Set(
    (Array.isArray(input.allowlistedDomains) ? input.allowlistedDomains : [])
      .map(normalizeDomain)
      .filter(Boolean),
  )];

  const sitePolicies = {};
  if (input.sitePolicies && typeof input.sitePolicies === 'object') {
    for (const [rawHost, rawPol] of Object.entries(input.sitePolicies)) {
      const host = normalizeDomain(rawHost);
      if (!host || !rawPol || typeof rawPol !== 'object') continue;
      const cleanedPol = {};
      for (const key of SITE_POLICY_KEYS) {
        if (rawPol[key] === true) cleanedPol[key] = true;
      }
      if (Object.keys(cleanedPol).length > 0) {
        sitePolicies[host] = cleanedPol;
      }
    }
  }

  const hostMatrix = {};
  if (input.hostMatrix && typeof input.hostMatrix === 'object') {
    for (const [rawSite, rawTargets] of Object.entries(input.hostMatrix)) {
      const siteHost = normalizeDomain(rawSite);
      if (!siteHost || !rawTargets || typeof rawTargets !== 'object') continue;
      const cleanedTargets = {};
      for (const [rawTp, mode] of Object.entries(rawTargets)) {
        const tpHost = normalizeDomain(rawTp);
        if (!tpHost || (mode !== 'block' && mode !== 'allow')) continue;
        cleanedTargets[tpHost] = mode;
      }
      if (Object.keys(cleanedTargets).length > 0) {
        hostMatrix[siteHost] = cleanedTargets;
      }
    }
  }

  const customNetworkRules = [...new Set(
    (Array.isArray(input.customNetworkRules) ? input.customNetworkRules : [])
      .map((r) => (typeof r === 'string' ? r.trim() : ''))
      .filter((r) => r && !r.startsWith('!') && !r.startsWith('#')),
  )];

  const customCosmeticRules = {};
  if (input.customCosmeticRules && typeof input.customCosmeticRules === 'object') {
    for (const [rawHost, selectors] of Object.entries(input.customCosmeticRules)) {
      const host = normalizeDomain(rawHost);
      if (!host || !Array.isArray(selectors)) continue;
      const cleaned = [...new Set(
        selectors.map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean),
      )];
      if (cleaned.length > 0) {
        customCosmeticRules[host] = cleaned;
      }
    }
  }

  return {
    enabledGlobal: input.enabledGlobal !== false,
    enabledRulesets,
    features,
    allowlistedDomains,
    sitePolicies,
    hostMatrix,
    customNetworkRules,
    customCosmeticRules,
  };
}

export function sanitizeSubscriptions(raw) {
  if (!Array.isArray(raw)) return [];
  const seenUrls = new Set();
  const list = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rawUrl = typeof item.url === 'string' ? item.url.trim() : '';
    let parsedUrl;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      continue;
    }
    if (!['https:', 'http:'].includes(parsedUrl.protocol)) continue;
    const url = parsedUrl.toString();
    if (seenUrls.has(url)) continue;
    seenUrls.add(url);

    list.push({
      id: typeof item.id === 'string' && item.id ? item.id : `sub_${list.length + 1}`,
      name: (typeof item.name === 'string' && item.name.trim()) || parsedUrl.hostname,
      url,
      enabled: item.enabled !== false,
      lastUpdated: typeof item.lastUpdated === 'string' ? item.lastUpdated : null,
      error: typeof item.error === 'string' ? item.error : null,
      networkRules: Array.isArray(item.networkRules) ? item.networkRules : [],
      cosmeticGeneric: Array.isArray(item.cosmeticGeneric) ? item.cosmeticGeneric : [],
      cosmeticDomains: item.cosmeticDomains && typeof item.cosmeticDomains === 'object' ? item.cosmeticDomains : {},
    });
  }
  return list;
}

export function sanitizeStats(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const byRuleset = {
    ads: Number(input.byRuleset?.ads) || 0,
    privacy: Number(input.byRuleset?.privacy) || 0,
    annoyances: Number(input.byRuleset?.annoyances) || 0,
    security: Number(input.byRuleset?.security) || 0,
    redirects: Number(input.byRuleset?.redirects) || 0,
    dynamic: Number(input.byRuleset?.dynamic) || 0,
    popups: Number(input.byRuleset?.popups) || 0,
  };

  const dailyHistory = {};
  if (input.dailyHistory && typeof input.dailyHistory === 'object') {
    const validDays = Object.entries(input.dailyHistory)
      .filter(([day, count]) => /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(count) && count > 0)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-30);
    for (const [day, count] of validDays) {
      dailyHistory[day] = count;
    }
  }

  const topDomains = {};
  if (input.topDomains && typeof input.topDomains === 'object') {
    const sorted = Object.entries(input.topDomains)
      .filter(([k, v]) => typeof k === 'string' && Number.isFinite(v) && v > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 40);
    for (const [k, v] of sorted) {
      topDomains[k] = v;
    }
  }
  return {
    totalBlocked: Number(input.totalBlocked) || 0,
    byRuleset,
    dailyHistory,
    topDomains,
  };
}

export async function getSettings() {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  return sanitizeSettings(stored[STORAGE_KEY]);
}

export async function saveSettings(nextSettings) {
  const sanitized = sanitizeSettings(nextSettings);
  await chrome.storage.local.set({ [STORAGE_KEY]: sanitized });
  return sanitized;
}

export async function updateSettings(updater) {
  const current = await getSettings();
  const updated = await updater(current);
  return saveSettings(updated);
}

export async function getSubscriptions() {
  const stored = await chrome.storage.local.get(SUBSCRIPTIONS_KEY);
  return sanitizeSubscriptions(stored[SUBSCRIPTIONS_KEY]);
}

export async function saveSubscriptions(subs) {
  const sanitized = sanitizeSubscriptions(subs);
  await chrome.storage.local.set({ [SUBSCRIPTIONS_KEY]: sanitized });
  return sanitized;
}

export async function getStats() {
  const stored = await chrome.storage.local.get(STATS_KEY);
  return sanitizeStats(stored[STATS_KEY]);
}

export async function saveStats(stats) {
  const sanitized = sanitizeStats(stats);
  await chrome.storage.local.set({ [STATS_KEY]: sanitized });
  return sanitized;
}

export async function resetStats() {
  return saveStats(DEFAULT_STATS);
}
