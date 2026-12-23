export const PLATFORM_ID = 'firefox';
export const PLATFORM_LABEL = 'Mozilla Firefox';
export const DEFAULT_MAX_DYNAMIC_RULES = 5000;
export const MAX_STATIC_RULES_TOTAL = 30000;
export const UNSUPPORTED_DNR_RESOURCE_TYPES = ['webtransport', 'webbundle'];

async function callPrivacyCompat(ext, targetObj, method, arg) {
  const fn = targetObj?.[method];
  if (typeof fn !== 'function') return undefined;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      void ext?.runtime?.lastError;
      resolve(val);
    };
    try {
      if (typeof globalThis.browser?.privacy?.network?.webRTCIPHandlingPolicy?.[method] === 'function') {
        const res = globalThis.browser.privacy.network.webRTCIPHandlingPolicy[method](arg);
        if (res && typeof res.then === 'function') {
          res.then(finish, () => finish(undefined));
          return;
        }
      }
      const maybePromise = fn.call(targetObj, arg, (res) => finish(res));
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(finish, () => finish(undefined));
      }
    } catch {
      finish(undefined);
    }
  });
}

export function detectCapabilities(ext = globalThis.browser ?? globalThis.chrome) {
  const dnr = ext?.declarativeNetRequest;
  const hasWebRequestTelemetry = Boolean(
    ext?.webRequest?.onErrorOccurred && ext?.webRequest?.onBeforeRedirect,
  );
  return {
    platform: PLATFORM_ID,
    platformLabel: PLATFORM_LABEL,
    jsSiteBlocking: false,
    webrtcPrivacy: Boolean(ext?.privacy?.network?.webRTCIPHandlingPolicy),
    dnrDebugFeedback: hasWebRequestTelemetry,
    dnrMatchTester: false,
    dnrMatchedRulesApi: typeof dnr?.getMatchedRules === 'function',
    dnrStaticCountApi: typeof dnr?.getAvailableStaticRuleCount === 'function',
    dnrActionBadgeApi: typeof dnr?.setExtensionActionOptions === 'function',
    chromeSync: Boolean(ext?.storage?.sync),
    storageSession: Boolean(ext?.storage?.session),
    maxDynamicRulesDefault: dnr?.MAX_NUMBER_OF_DYNAMIC_RULES ?? DEFAULT_MAX_DYNAMIC_RULES,
    guaranteedStaticRulesDefault: dnr?.GUARANTEED_MINIMUM_STATIC_RULES ?? 30000,
    unsupportedDnrResourceTypes: UNSUPPORTED_DNR_RESOURCE_TYPES,
    jsSiteBlockingNote: 'Per-site JavaScript toggle is Chrome-only and not supported in Firefox MV3.',
    dnrFeedbackNote: hasWebRequestTelemetry
      ? 'URL Match Tester is Chrome-only; live Firefox block counters & telemetry use read-only webRequest observation.'
      : 'Real-time DNR network rule logging and match-testing are Chrome-only APIs; popup/popunder blocking and DOM cosmetic auditing remain active.',
  };
}

export async function applyWebRtcPolicy(ext, blockWebRtc) {
  const api = ext?.privacy?.network?.webRTCIPHandlingPolicy;
  if (!api) return { supported: false };
  if (blockWebRtc) {
    await callPrivacyCompat(ext, api, 'set', { value: 'disable_non_proxied_udp' });
  } else {
    await callPrivacyCompat(ext, api, 'clear', {});
  }
  return { supported: true, enabled: Boolean(blockWebRtc) };
}

export async function applyJsSiteBlocking() {
  return { supported: false, count: 0 };
}

export async function syncExtensionActionOptions(ext, showBadge) {
  const fn = ext?.declarativeNetRequest?.setExtensionActionOptions;
  if (typeof fn !== 'function') return { supported: false };
  try {
    await fn.call(ext.declarativeNetRequest, { displayActionCountAsBadgeText: Boolean(showBadge) });
    return { supported: true };
  } catch {
    return { supported: false };
  }
}

export async function testUrlMatchOutcome() {
  return {
    supported: false,
    matchedRules: [],
    reason: 'chrome.declarativeNetRequest.testMatchOutcome() is not supported in Firefox MV3.',
  };
}

export async function getMatchedRulesCountForTab(ext, tabId) {
  const fn = ext?.declarativeNetRequest?.getMatchedRules;
  if (typeof fn !== 'function') return null;
  try {
    const res = await fn.call(ext.declarativeNetRequest, { tabId });
    return Array.isArray(res?.rulesMatchedInfo) ? res.rulesMatchedInfo.length : 0;
  } catch {
    return null;
  }
}

export async function syncTabBadge(ext, tabId, count, settings) {
  if (typeof tabId !== 'number' || tabId < 0 || !ext?.action?.setBadgeText) return false;
  try {
    if (!settings?.enabledGlobal) {
      await ext.action.setBadgeText({ text: 'OFF', tabId });
      if (ext.action.setBadgeBackgroundColor) {
        await ext.action.setBadgeBackgroundColor({ color: '#64748b', tabId });
      }
      return true;
    }
    const showBadge = settings?.features?.showBadgeCount !== false;
    const text = showBadge && count > 0 ? (count > 999 ? '999+' : String(count)) : '';
    await ext.action.setBadgeText({ text, tabId });
    if (ext.action.setBadgeBackgroundColor && text) {
      await ext.action.setBadgeBackgroundColor({ color: '#4f46e5', tabId });
    }
    return true;
  } catch {
    return false;
  }
}

function normalizeHostSafe(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().replace(/^www\./, '').replace(/\.+$/, '');
}

function hostHierarchy(host) {
  const out = [];
  const parts = host.split('.').filter(Boolean);
  for (let i = 0; i < parts.length; i += 1) {
    out.push(parts.slice(i).join('.'));
  }
  return out;
}

function isHostInArray(host, list) {
  if (!host || !Array.isArray(list) || list.length === 0) return false;
  const norm = normalizeHostSafe(host);
  return hostHierarchy(norm).some((h) => list.includes(h));
}

function compileRulesetIndex(rules) {
  const domainMap = new Map();
  const patterns = [];
  for (const r of rules || []) {
    if (r?.action?.type !== 'block') continue;
    const c = r.condition || {};
    if (c.initiatorDomains || c.requestMethods) continue;
    const rt = Array.isArray(c.resourceTypes) ? new Set(c.resourceTypes) : null;
    const exRt = Array.isArray(c.excludedResourceTypes) ? new Set(c.excludedResourceTypes) : null;
    const uf = c.urlFilter || '';

    if (Array.isArray(c.requestDomains) && !uf) {
      for (const dom of c.requestDomains) {
        const clean = normalizeHostSafe(dom);
        if (clean && !domainMap.has(clean)) domainMap.set(clean, { id: r.id, rt, exRt });
      }
      continue;
    }

    if (/^\|\|[^/*^?]+\^?$/.test(uf)) {
      const clean = normalizeHostSafe(uf.slice(2).replace(/\^$/, ''));
      if (clean && !domainMap.has(clean)) domainMap.set(clean, { id: r.id, rt, exRt });
      continue;
    }

    if (uf.startsWith('||') && !uf.includes('*') && !uf.includes('?')) {
      const stripped = uf.slice(2).replace(/\^/g, '');
      const slash = stripped.indexOf('/');
      if (slash > 0) {
        const host = normalizeHostSafe(stripped.slice(0, slash));
        const pathPrefix = stripped.slice(slash).toLowerCase();
        if (host && patterns.length < 4000) {
          patterns.push({ id: r.id, host, pathPrefix, rt, exRt });
        }
      }
    } else if (!uf.includes('*') && !uf.includes('?') && uf.length >= 6 && uf.length <= 40) {
      const cleanNeedle = uf.replace(/^\||\|$/g, '').replace(/\^/g, '').toLowerCase();
      if (cleanNeedle.length >= 6 && patterns.length < 4000) {
        patterns.push({ id: r.id, needle: cleanNeedle, rt, exRt });
      }
    }
  }
  return { domainMap, patterns };
}

export function registerDnrDebugListener(ext, listener) {
  if (!ext?.webRequest?.onErrorOccurred || !ext?.webRequest?.onBeforeRedirect) {
    return false;
  }
  const extBaseUrl = ext.runtime?.getURL?.('') || '';
  let cachedSettings = null;
  let rulesetIndexes = null;
  let initPromise = null;

  async function refreshCachedSettings() {
    try {
      const stored = await ext.storage?.local?.get?.('shadowBlockerSettings');
      cachedSettings = stored?.shadowBlockerSettings || { enabledGlobal: true, enabledRulesets: { ads: true, privacy: true, annoyances: true, security: true } };
    } catch {
      cachedSettings = { enabledGlobal: true, enabledRulesets: { ads: true, privacy: true, annoyances: true, security: true } };
    }
  }

  async function ensureInitialized() {
    if (rulesetIndexes) return rulesetIndexes;
    if (!initPromise) {
      initPromise = (async () => {
        await refreshCachedSettings();
        const indexes = {};
        for (const name of ['ads', 'privacy', 'annoyances', 'security']) {
          try {
            const url = ext.runtime.getURL(`rulesets/${name}.json`);
            const res = await fetch(url);
            if (res.ok) {
              const rules = await res.json();
              indexes[name] = compileRulesetIndex(rules);
            }
          } catch {
            // Optional ruleset
          }
        }
        rulesetIndexes = indexes;
        return indexes;
      })();
    }
    return initPromise;
  }

  if (ext.storage?.onChanged?.addListener) {
    ext.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes?.shadowBlockerSettings?.newValue) {
        cachedSettings = changes.shadowBlockerSettings.newValue;
      }
    });
  }

  function typeMatches(entry, type) {
    if (entry.rt && !entry.rt.has(type)) return false;
    if (entry.exRt && entry.exRt.has(type)) return false;
    return true;
  }

  function findMatchedRule(reqUrl, reqType, initiatorHost) {
    const s = cachedSettings;
    if (!s || s.enabledGlobal === false) return null;
    if (initiatorHost && isHostInArray(initiatorHost, s.allowlistedDomains)) return null;

    let parsed;
    try {
      parsed = new URL(reqUrl);
    } catch {
      return null;
    }
    const reqHost = normalizeHostSafe(parsed.hostname);
    if (!reqHost) return null;
    if (isHostInArray(reqHost, s.allowlistedDomains)) return null;

    const matrixMode = initiatorHost ? s.hostMatrix?.[initiatorHost]?.[reqHost] : null;
    if (matrixMode === 'allow') return null;
    if (matrixMode === 'block') return { rulesetId: 'dynamic', ruleId: 9500 };

    const isThirdParty = Boolean(initiatorHost && reqHost !== initiatorHost && !reqHost.endsWith(`.${initiatorHost}`));
    if (isThirdParty && initiatorHost) {
      const pol = s.sitePolicies?.[initiatorHost];
      if (pol?.block3pScripts && reqType === 'script') return { rulesetId: 'dynamic', ruleId: 9000 };
      if (pol?.block3pFrames && reqType === 'sub_frame') return { rulesetId: 'dynamic', ruleId: 9001 };
      if (pol?.blockRemoteFonts && reqType === 'font') return { rulesetId: 'dynamic', ruleId: 9002 };
    }

    const reqHierarchy = hostHierarchy(reqHost);
    const reqPath = `${parsed.pathname}${parsed.search}`.toLowerCase();
    const lowerUrl = reqUrl.toLowerCase();

    for (const name of ['ads', 'privacy', 'annoyances', 'security']) {
      if (s.enabledRulesets?.[name] === false) continue;
      if (name === 'security' && reqType === 'main_frame') continue;
      const idx = rulesetIndexes?.[name];
      if (!idx) continue;

      for (const h of reqHierarchy) {
        const hit = idx.domainMap.get(h);
        if (hit && typeMatches(hit, reqType)) {
          return { rulesetId: name, ruleId: hit.id };
        }
      }
      for (const p of idx.patterns) {
        if (!typeMatches(p, reqType)) continue;
        if (p.host) {
          if (reqHierarchy.includes(p.host) && reqPath.startsWith(p.pathPrefix)) {
            return { rulesetId: name, ruleId: p.id };
          }
        } else if (p.needle && lowerUrl.includes(p.needle)) {
          return { rulesetId: name, ruleId: p.id };
        }
      }
    }
    return null;
  }

  ext.webRequest.onBeforeRedirect.addListener(
    (details) => {
      if (!extBaseUrl || !details?.redirectUrl?.startsWith(extBaseUrl)) return;
      const initiator = details.originUrl || details.documentUrl || '';
      listener({
        rule: { ruleId: 300000, rulesetId: 'redirects' },
        request: {
          url: details.url,
          tabId: details.tabId,
          type: details.type || 'other',
          initiator,
        },
      });
    },
    { urls: ['<all_urls>'] },
  );

  ext.webRequest.onErrorOccurred.addListener(
    async (details) => {
      if (details?.error !== 'NS_ERROR_ABORT' || !details?.url) return;
      await ensureInitialized();
      const initiator = details.originUrl || details.documentUrl || '';
      let initiatorHost = '';
      try {
        initiatorHost = initiator ? normalizeHostSafe(new URL(initiator).hostname) : '';
      } catch {
        initiatorHost = '';
      }
      const matched = findMatchedRule(details.url, details.type || 'other', initiatorHost);
      if (!matched) return;
      listener({
        rule: matched,
        request: {
          url: details.url,
          tabId: details.tabId,
          type: details.type || 'other',
          initiator,
        },
      });
    },
    { urls: ['<all_urls>'] },
  );

  return true;
}
