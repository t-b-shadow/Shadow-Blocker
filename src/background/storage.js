export const STATIC_RULESET_IDS = ['ads', 'privacy', 'annoyances', 'redirects'];

export const RULE_PRIORITY = {
  ALLOWLIST: 10000000,
  USER_BLOCK: 3000000,
  REDIRECT: 2000000,
};

export const DYNAMIC_ID_BASE = {
  ALLOWLIST_MAIN: 100,
  ALLOWLIST_INITIATOR: 5000,
  USER_BLOCK: 10000,
};

export const DEFAULT_SETTINGS = {
  enabledGlobal: true,
  enabledRulesets: {
    ads: true,
    privacy: true,
    annoyances: true,
  },
  allowlistedDomains: [],
  customNetworkRules: [],
  customCosmeticRules: {},
};

const STORAGE_KEY = 'shadowBlockerSettings';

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

export function sanitizeSettings(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const enabledRulesets = {
    ads: input.enabledRulesets?.ads !== false,
    privacy: input.enabledRulesets?.privacy !== false,
    annoyances: input.enabledRulesets?.annoyances !== false,
  };

  const allowlistedDomains = [...new Set(
    (Array.isArray(input.allowlistedDomains) ? input.allowlistedDomains : [])
      .map(normalizeDomain)
      .filter(Boolean),
  )];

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
    allowlistedDomains,
    customNetworkRules,
    customCosmeticRules,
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
