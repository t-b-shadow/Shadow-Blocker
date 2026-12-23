import {
  RULE_PRIORITY,
  DEFAULT_SETTINGS,
  SITE_POLICY_KEYS,
  getDomainHierarchy,
  getLocalDateKey,
  getSettings,
  getSitePolicy,
  getStats,
  getSubscriptions,
  isDomainInList,
  normalizeDomain,
  resetStats,
  saveSettings,
  saveStats,
  saveSubscriptions,
  sanitizeSubscriptions,
  updateSettings,
} from './storage.js';
import {
  parseCustomNetworkRule,
  syncAllRulesWithChrome,
} from './dynamic-rules.js';
import {
  resolveCosmeticSelectorsForHost,
  resolveProceduralRulesForHost,
} from './cosmetic-resolver.js';
import { compileCustomFilterList } from './custom-list-compiler.js';
import { ALL_RESOURCE_TYPES, sanitizeDnrRulesForPlatform } from './filter-utils.js';
import {
  getChromeSyncMeta,
  pullFromChromeSync,
  pushToChromeSync,
} from './sync-store.js';
import {
  QUICK_FIXES_URL,
  getQuickFixesState,
  parseQuickFixesText,
  saveQuickFixesState,
} from './quick-fixes.js';
import {
  applyJsSiteBlocking,
  applyWebRtcPolicy,
  getCapabilities,
  getExt,
  getMatchedRulesCountForTab,
  registerDnrDebugListener,
  syncExtensionActionOptions,
  syncTabBadge,
  testUrlMatchOutcome,
} from '../platform/index.js';

const MAX_TAB_LOGS = 120;
const MAX_GLOBAL_LOGS = 400;
const tabMatchedLogs = new Map(); // tabId -> Array<MatchedEntry>
const globalRecentLogs = [];
const loggerPorts = new Set();
const tabHostMap = new Map(); // tabId -> hostname
const lastSecurityBlockByTab = new Map(); // tabId -> { url, hostname, ruleId, timestamp }
let sessionBypassSeq = 700000;
let globalLogSeq = 0;
let cachedCosmeticIndex = null;
let cachedProceduralIndex = null;
let cachedMeta = null;
let latestSettingsSnapshot = DEFAULT_SETTINGS;

// Throttled stats delta aggregator
let pendingStatsTotal = 0;
const pendingRulesetDeltas = {
  ads: 0,
  privacy: 0,
  annoyances: 0,
  security: 0,
  redirects: 0,
  dynamic: 0,
  popups: 0,
};
const pendingDomainDeltas = new Map();
let statsFlushTimer = null;

async function flushStats() {
  statsFlushTimer = null;
  if (pendingStatsTotal === 0) return;

  const deltaTotal = pendingStatsTotal;
  const rulesetCopy = { ...pendingRulesetDeltas };
  const domainEntries = [...pendingDomainDeltas.entries()];

  pendingStatsTotal = 0;
  for (const k of Object.keys(pendingRulesetDeltas)) pendingRulesetDeltas[k] = 0;
  pendingDomainDeltas.clear();

  const current = await getStats();
  const todayKey = getLocalDateKey();
  current.totalBlocked += deltaTotal;
  current.dailyHistory[todayKey] = (current.dailyHistory[todayKey] || 0) + deltaTotal;
  for (const [k, v] of Object.entries(rulesetCopy)) {
    if (v > 0 && k in current.byRuleset) {
      current.byRuleset[k] += v;
    }
  }
  for (const [host, count] of domainEntries) {
    current.topDomains[host] = (current.topDomains[host] || 0) + count;
  }
  await saveStats(current);
}

function recordMatchForStats(rulesetId, rawUrl) {
  pendingStatsTotal += 1;
  const baseRuleset = typeof rulesetId === 'string' ? rulesetId.split('_')[0] : '';
  const bucket = ['ads', 'privacy', 'annoyances', 'security', 'redirects', 'popups'].includes(baseRuleset)
    ? baseRuleset
    : 'dynamic';
  pendingRulesetDeltas[bucket] += 1;

  try {
    const host = normalizeDomain(new URL(rawUrl).hostname);
    if (host) {
      pendingDomainDeltas.set(host, (pendingDomainDeltas.get(host) || 0) + 1);
    }
  } catch {
    // Ignore non-HTTP URLs
  }

  if (!statsFlushTimer) {
    statsFlushTimer = setTimeout(() => {
      void flushStats();
    }, 2000);
  }
}

async function loadCosmeticIndex() {
  if (cachedCosmeticIndex) return cachedCosmeticIndex;
  try {
    const url = chrome.runtime.getURL('rulesets/cosmetic-domains.json');
    const res = await fetch(url);
    cachedCosmeticIndex = await res.json();
  } catch (err) {
    console.warn('Failed to load cosmetic-domains.json:', err);
    cachedCosmeticIndex = { conditionalGeneric: { ads: [], annoyances: [] }, domains: {} };
  }
  return cachedCosmeticIndex;
}

async function loadProceduralIndex() {
  if (cachedProceduralIndex) return cachedProceduralIndex;
  try {
    const url = chrome.runtime.getURL('rulesets/procedural-rules.json');
    const res = await fetch(url);
    cachedProceduralIndex = await res.json();
  } catch (err) {
    console.warn('Failed to load procedural-rules.json:', err);
    cachedProceduralIndex = { generic: [], domains: {} };
  }
  return cachedProceduralIndex;
}

async function loadMeta() {
  if (cachedMeta) return cachedMeta;
  try {
    const url = chrome.runtime.getURL('rulesets/meta.json');
    const res = await fetch(url);
    cachedMeta = await res.json();
  } catch {
    cachedMeta = null;
  }
  return cachedMeta;
}

async function configureBadge(settings) {
  latestSettingsSnapshot = settings ?? DEFAULT_SETTINGS;
  const ext = getExt();
  try {
    const showBadge = Boolean(settings.enabledGlobal && settings.features?.showBadgeCount !== false);
    if (ext?.action?.setBadgeText) {
      await ext.action.setBadgeText({ text: settings.enabledGlobal ? '' : 'OFF' });
    }
    await syncExtensionActionOptions(showBadge, ext);
    if (ext?.action?.setBadgeBackgroundColor) {
      await ext.action.setBadgeBackgroundColor({
        color: settings.enabledGlobal ? '#4f46e5' : '#64748b',
      });
    }
    if (!getCapabilities(ext).dnrActionBadgeApi && typeof ext?.tabs?.query === 'function') {
      const tabs = await ext.tabs.query({});
      for (const tab of tabs) {
        if (typeof tab?.id === 'number' && tab.id >= 0) {
          const count = tabMatchedLogs.get(tab.id)?.length ?? 0;
          await syncTabBadge(tab.id, count, latestSettingsSnapshot, ext);
        }
      }
    }
  } catch (err) {
    console.warn('Badge config warning:', err);
  }
}

const SUBSCRIPTION_ALARM_NAME = 'shadow-update-subscriptions';
const AUTO_UPDATE_KEY = 'shadowBlockerLastAutoUpdate';

async function syncSubscriptionAlarm(settings) {
  if (!chrome.alarms) return;
  try {
    const enabled = Boolean(
      settings.enabledGlobal &&
      (settings.features?.autoUpdateSubscriptions !== false || settings.features?.autoSyncQuickFixes !== false),
    );
    if (enabled) {
      const existing = await chrome.alarms.get(SUBSCRIPTION_ALARM_NAME);
      if (!existing) {
        chrome.alarms.create(SUBSCRIPTION_ALARM_NAME, { periodInMinutes: 1440 });
      }
    } else {
      await chrome.alarms.clear(SUBSCRIPTION_ALARM_NAME);
    }
  } catch (err) {
    console.warn('Alarm setup warning:', err);
  }
}

async function syncWebRtcPrivacyPolicy(settings) {
  const blockWebRtc = Boolean(settings.enabledGlobal && settings.features?.blockWebRtcLeak === true);
  await applyWebRtcPolicy(blockWebRtc);
}

async function syncJsContentSettings(settings) {
  const blockedHosts = settings.enabledGlobal
    ? Object.entries(settings.sitePolicies ?? {})
        .filter(([, pol]) => pol?.blockJavascript === true)
        .map(([host]) => normalizeDomain(host))
        .filter((host) => Boolean(host && !isDomainInList(host, settings.allowlistedDomains)))
    : [];
  await applyJsSiteBlocking(blockedHosts);
}

async function refreshQuickFixesNow() {
  try {
    const text = await fetchSubscriptionText(QUICK_FIXES_URL);
    const parsed = parseQuickFixesText(text);
    const saved = await saveQuickFixesState(parsed);
    const [settings, subs] = await Promise.all([getSettings(), getSubscriptions()]);
    await syncEverythingWithChrome(settings, subs);
    return saved;
  } catch (err) {
    const prev = await getQuickFixesState();
    const errored = {
      ...(prev || {}),
      error: err?.message ?? 'Quick-fixes sync failed',
    };
    await saveQuickFixesState(errored);
    throw err;
  }
}

const SESSION_ALLOWLIST_KEY = 'shadowSessionAllowlist';
const SESSION_PAUSE_ID_BASE = 750000;
const SESSION_PAUSE_MAX = 500;
let memorySessionAllowlist = [];

async function getSessionAllowlist() {
  try {
    if (chrome.storage?.session) {
      const stored = await chrome.storage.session.get(SESSION_ALLOWLIST_KEY);
      const arr = Array.isArray(stored?.[SESSION_ALLOWLIST_KEY]) ? stored[SESSION_ALLOWLIST_KEY] : [];
      memorySessionAllowlist = arr.map((d) => normalizeDomain(d)).filter(Boolean);
      return memorySessionAllowlist;
    }
  } catch {
    // Fallback to in-memory list
  }
  return memorySessionAllowlist;
}

async function saveSessionAllowlist(domains) {
  const unique = [...new Set((domains || []).map((d) => normalizeDomain(d)).filter(Boolean))].slice(
    0,
    SESSION_PAUSE_MAX,
  );
  memorySessionAllowlist = unique;
  try {
    if (chrome.storage?.session) {
      await chrome.storage.session.set({ [SESSION_ALLOWLIST_KEY]: unique });
    }
  } catch {
    // Ignore session storage errors in tests
  }
  return unique;
}

async function syncSessionAllowlistRules(enabledDomains) {
  if (!chrome.declarativeNetRequest?.updateSessionRules) return;
  const existing = await chrome.declarativeNetRequest.getSessionRules();
  const removeRuleIds = existing
    .map((r) => r.id)
    .filter((id) => id >= SESSION_PAUSE_ID_BASE && id < SESSION_PAUSE_ID_BASE + SESSION_PAUSE_MAX * 2);

  const addRules = [];
  enabledDomains.forEach((domain, idx) => {
    addRules.push(
      {
        id: SESSION_PAUSE_ID_BASE + idx * 2,
        priority: RULE_PRIORITY.ALLOWLIST,
        action: { type: 'allowAllRequests' },
        condition: {
          requestDomains: [domain],
          resourceTypes: ['main_frame', 'sub_frame'],
        },
      },
      {
        id: SESSION_PAUSE_ID_BASE + idx * 2 + 1,
        priority: RULE_PRIORITY.ALLOWLIST,
        action: { type: 'allow' },
        condition: {
          initiatorDomains: [domain],
          resourceTypes: ALL_RESOURCE_TYPES,
        },
      },
    );
  });

  const caps = getCapabilities();
  const sanitizedAddRules = sanitizeDnrRulesForPlatform(addRules, caps.unsupportedDnrResourceTypes);

  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds,
    addRules: sanitizedAddRules,
  });
}

async function syncEverythingWithChrome(settings, subscriptions = []) {
  const [sessionAllowlisted, quickFixes] = await Promise.all([
    getSessionAllowlist(),
    getQuickFixesState(),
  ]);
  await Promise.all([
    syncAllRulesWithChrome(settings, subscriptions, sessionAllowlisted, quickFixes),
    syncSessionAllowlistRules(settings.enabledGlobal ? sessionAllowlisted : []),
    syncWebRtcPrivacyPolicy(settings),
    syncJsContentSettings(settings),
  ]);
}

function mergeSessionIntoSettings(settings, sessionAllowlisted) {
  if (!Array.isArray(sessionAllowlisted) || sessionAllowlisted.length === 0) {
    return settings;
  }
  return {
    ...settings,
    allowlistedDomains: [...new Set([...(settings.allowlistedDomains || []), ...sessionAllowlisted])],
  };
}

function maybeAutoSyncChrome(settings, subscriptions) {
  if (!settings?.features?.autoSyncChrome) return;
  void pushToChromeSync(settings, subscriptions).catch((err) => {
    console.warn('Chrome auto-sync warning:', err);
  });
}

async function refreshEnabledSubscriptions(targetId = null) {
  const [subs, settings] = await Promise.all([getSubscriptions(), getSettings()]);
  const nextSubs = await Promise.all(subs.map(async (sub) => {
    if (targetId && sub.id !== targetId) return sub;
    if (!targetId && !sub.enabled) return sub;
    try {
      const text = await fetchSubscriptionText(sub.url);
      const compiled = compileCustomFilterList(text);
      return {
        ...sub,
        lastUpdated: new Date().toISOString(),
        error: null,
        networkRules: compiled.networkRules,
        cosmeticGeneric: compiled.cosmeticGeneric,
        cosmeticDomains: compiled.cosmeticDomains,
      };
    } catch (err) {
      return { ...sub, error: err?.message ?? 'Refresh failed' };
    }
  }));
  const saved = await saveSubscriptions(nextSubs);
  await syncEverythingWithChrome(settings, saved);
  return saved;
}

function setupContextMenus() {
  if (!chrome.contextMenus) return;
  try {
    chrome.contextMenus.removeAll(() => {
      void chrome.runtime.lastError;
      const items = [
        {
          id: 'shadow-pick-element',
          title: 'Block Element (Shadow Blocker)',
          contexts: ['page', 'frame', 'selection', 'link', 'image', 'video', 'audio'],
        },
        {
          id: 'shadow-zap-element',
          title: 'Zap Element (1-Click)',
          contexts: ['page', 'frame', 'selection', 'link', 'image', 'video', 'audio'],
        },
        {
          id: 'shadow-sep-1',
          type: 'separator',
          contexts: ['page', 'frame', 'selection', 'link', 'image', 'video', 'audio'],
        },
        {
          id: 'shadow-pause-once',
          title: 'Pause Once (This Session)',
          contexts: ['page'],
        },
        {
          id: 'shadow-toggle-site',
          title: 'Pause / Resume on This Site',
          contexts: ['page'],
        },
      ];
      for (const item of items) {
        chrome.contextMenus.create(item, () => void chrome.runtime.lastError);
      }
    });
  } catch (err) {
    console.warn('Context menu setup warning:', err);
  }
}

async function initializeExtension() {
  setupContextMenus();
  const [settings, subscriptions] = await Promise.all([getSettings(), getSubscriptions()]);
  await syncEverythingWithChrome(settings, subscriptions);
  await configureBadge(settings);
  await syncSubscriptionAlarm(settings);
}

chrome.runtime.onInstalled.addListener(() => {
  void initializeExtension();
});

chrome.runtime.onStartup.addListener(() => {
  void initializeExtension();
});

if (chrome.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name !== SUBSCRIPTION_ALARM_NAME) return;
    getSettings()
      .then(async (settings) => {
        if (!settings.enabledGlobal) return;
        if (settings.features?.autoUpdateSubscriptions !== false) {
          await refreshEnabledSubscriptions();
          await chrome.storage.local.set({ [AUTO_UPDATE_KEY]: new Date().toISOString() });
        }
        if (settings.features?.autoSyncQuickFixes !== false) {
          await refreshQuickFixesNow().catch((err) => console.warn('Scheduled quick-fixes update failed:', err));
        }
      })
      .catch((err) => console.warn('Scheduled subscription update failed:', err));
  });
}

function extractHostnameSafe(rawUrl) {
  try {
    return normalizeDomain(new URL(rawUrl).hostname) || '';
  } catch {
    return '';
  }
}

function pushGlobalLog(rawEntry) {
  globalLogSeq += 1;
  const entry = {
    id: globalLogSeq,
    ...rawEntry,
  };
  globalRecentLogs.unshift(entry);
  if (globalRecentLogs.length > MAX_GLOBAL_LOGS) {
    globalRecentLogs.length = MAX_GLOBAL_LOGS;
  }
  for (const port of loggerPorts) {
    try {
      port.postMessage({ type: 'NEW_LOG', entry });
    } catch {
      loggerPorts.delete(port);
    }
  }
}

registerDnrDebugListener((info) => {
  const rawRulesetId = info.rule?.rulesetId || 'dynamic';
  const rulesetId = typeof rawRulesetId === 'string' ? rawRulesetId.split('_')[0] : 'dynamic';
  if (info.request?.url) {
    recordMatchForStats(rulesetId, info.request.url);
  }

  const tabId = info.request?.tabId;
  const url = info.request?.url || '';
  const type = info.request?.type || 'request';
  const requestHost = extractHostnameSafe(url);
  const initiatorHost = info.request?.initiator ? extractHostnameSafe(info.request.initiator) : '';

  if (typeof tabId === 'number' && tabId >= 0 && type === 'main_frame' && requestHost) {
    tabHostMap.set(tabId, requestHost);
  }

  pushGlobalLog({
    timestamp: Date.now(),
    tabId: typeof tabId === 'number' ? tabId : -1,
    tabHost: (typeof tabId === 'number' ? tabHostMap.get(tabId) : '') || initiatorHost || 'background',
    url,
    requestHost,
    type,
    ruleId: info.rule.ruleId,
    rulesetId,
  });

  if (typeof tabId !== 'number' || tabId < 0) return;

  if (rulesetId === 'security' && type === 'main_frame' && url) {
    lastSecurityBlockByTab.set(tabId, {
      url,
      hostname: requestHost,
      ruleId: info.rule.ruleId,
      timestamp: Date.now(),
    });
  }

  const list = tabMatchedLogs.get(tabId) ?? [];
  list.unshift({
    timestamp: Date.now(),
    url,
    type,
    ruleId: info.rule.ruleId,
    rulesetId,
  });
  if (list.length > MAX_TAB_LOGS) {
    list.length = MAX_TAB_LOGS;
  }
  tabMatchedLogs.set(tabId, list);
  void syncTabBadge(tabId, list.length, latestSettingsSnapshot);
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'shadow-logger') return;
  loggerPorts.add(port);
  try {
    port.postMessage({ type: 'INIT_SNAPSHOT', entries: globalRecentLogs });
  } catch {
    loggerPorts.delete(port);
  }
  port.onDisconnect.addListener(() => {
    loggerPorts.delete(port);
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabMatchedLogs.delete(tabId);
  lastSecurityBlockByTab.delete(tabId);
  tabHostMap.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url) {
    const host = extractHostnameSafe(changeInfo.url);
    if (host) tabHostMap.set(tabId, host);
  }
  if (changeInfo.status === 'loading' && changeInfo.url) {
    tabMatchedLogs.delete(tabId);
    void syncTabBadge(tabId, 0, latestSettingsSnapshot);
  }
});

async function getActiveTabInfo() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return { tabId: null, url: '', hostname: null };
  let hostname = null;
  if (tab.url && /^https?:\/\//i.test(tab.url)) {
    try {
      hostname = normalizeDomain(new URL(tab.url).hostname);
    } catch {
      hostname = null;
    }
  }
  return { tabId: tab.id ?? null, url: tab.url ?? '', hostname };
}

async function getMatchedCountForTab(tabId) {
  if (typeof tabId !== 'number' || tabId < 0) return 0;
  try {
    const apiCount = await getMatchedRulesCountForTab(tabId);
    if (typeof apiCount === 'number') {
      return apiCount;
    }
  } catch {
    // Fallback to logged entries (e.g. Firefox MV3 or CWS build without feedback permission)
  }
  return (tabMatchedLogs.get(tabId) ?? []).length;
}

async function fetchSubscriptionText(url, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function summarizeSubscriptions(subs) {
  return subs.map((sub) => ({
    id: sub.id,
    name: sub.name,
    url: sub.url,
    enabled: sub.enabled,
    lastUpdated: sub.lastUpdated,
    error: sub.error,
    networkCount: sub.networkRules?.length ?? 0,
    cosmeticCount:
      (sub.cosmeticGeneric?.length ?? 0) +
      Object.values(sub.cosmeticDomains ?? {}).reduce((sum, e) => sum + (e.hide?.length ?? 0), 0),
  }));
}

async function safeDnrCall(fn, fallbackValue) {
  if (typeof fn !== 'function') return fallbackValue;
  try {
    return await fn();
  } catch {
    return fallbackValue;
  }
}

async function buildOptionsPayload() {
  await flushStats();
  const ext = getExt();
  const caps = getCapabilities(ext);
  const dnr = ext?.declarativeNetRequest;
  const [
    settings,
    subscriptions,
    stats,
    meta,
    availableStaticRules,
    dynamicRules,
    enabledRulesets,
    autoUpdateStored,
    syncMeta,
    quickFixesState,
  ] = await Promise.all([
    getSettings(),
    getSubscriptions(),
    getStats(),
    loadMeta(),
    safeDnrCall(dnr?.getAvailableStaticRuleCount?.bind(dnr), null),
    safeDnrCall(dnr?.getDynamicRules?.bind(dnr), []),
    safeDnrCall(dnr?.getEnabledRulesets?.bind(dnr), []),
    chrome.storage.local.get(AUTO_UPDATE_KEY),
    getChromeSyncMeta(),
    getQuickFixesState(),
  ]);

  return {
    capabilities: caps,
    settings,
    subscriptions: summarizeSubscriptions(subscriptions),
    stats,
    meta,
    recentLogs: globalRecentLogs.slice(0, 20),
    lastAutoUpdateAt: autoUpdateStored[AUTO_UPDATE_KEY] ?? null,
    syncMeta,
    quickFixes: quickFixesState
      ? {
          lastSyncedAt: quickFixesState.lastSyncedAt ?? null,
          networkCount: quickFixesState.networkCount ?? 0,
          cosmeticCount: quickFixesState.cosmeticCount ?? 0,
          proceduralCount: quickFixesState.proceduralCount ?? 0,
          error: quickFixesState.error ?? null,
        }
      : null,
    quotas: {
      platform: caps.platform,
      platformLabel: caps.platformLabel,
      availableStaticRules,
      dynamicRulesCount: Array.isArray(dynamicRules) ? dynamicRules.length : 0,
      maxDynamicRules: dnr?.MAX_NUMBER_OF_DYNAMIC_RULES ?? caps.maxDynamicRulesDefault ?? 30000,
      maxUnsafeDynamicRules: dnr?.MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES ?? 5000,
      guaranteedStaticRules: dnr?.GUARANTEED_MINIMUM_STATIC_RULES ?? caps.guaranteedStaticRulesDefault ?? 30000,
      enabledRulesets: Array.isArray(enabledRulesets) ? enabledRulesets : [],
    },
  };
}

async function togglePermanentAllowlist(rawHostname) {
  const domain = normalizeDomain(rawHostname);
  if (!domain) throw new Error('Invalid hostname');
  const [next, subs] = await Promise.all([
    updateSettings((curr) => {
      const alreadyPaused = isDomainInList(domain, curr.allowlistedDomains);
      let allowlistedDomains;
      if (alreadyPaused) {
        const hierarchy = new Set(getDomainHierarchy(domain));
        allowlistedDomains = curr.allowlistedDomains.filter((d) => !hierarchy.has(d));
      } else {
        allowlistedDomains = [...curr.allowlistedDomains, domain];
      }
      return { ...curr, allowlistedDomains };
    }),
    getSubscriptions(),
  ]);
  await syncEverythingWithChrome(next, subs);
  maybeAutoSyncChrome(next, subs);
  return {
    settings: next,
    siteAllowlisted: isDomainInList(domain, next.allowlistedDomains),
  };
}

async function toggleSessionAllowlist(rawHostname) {
  const domain = normalizeDomain(rawHostname);
  if (!domain) throw new Error('Invalid hostname');
  const [currSession, settings, subs] = await Promise.all([
    getSessionAllowlist(),
    getSettings(),
    getSubscriptions(),
  ]);
  const alreadyPaused = isDomainInList(domain, currSession);
  let nextSession;
  if (alreadyPaused) {
    const hierarchy = new Set(getDomainHierarchy(domain));
    nextSession = currSession.filter((d) => !hierarchy.has(d));
  } else {
    nextSession = [...currSession, domain];
  }
  const savedSession = await saveSessionAllowlist(nextSession);
  await syncEverythingWithChrome(settings, subs);
  return {
    sessionAllowlisted: savedSession,
    siteSessionPaused: isDomainInList(domain, savedSession),
  };
}

async function mergeImportedSubscriptions(importedSubs, existingSubs) {
  const sanitizedMeta = sanitizeSubscriptions(importedSubs);
  return Promise.all(sanitizedMeta.map(async (metaSub) => {
    const existing = existingSubs.find((s) => s.url === metaSub.url);
    if (existing) {
      return { ...existing, name: metaSub.name, enabled: metaSub.enabled };
    }
    try {
      const text = await fetchSubscriptionText(metaSub.url);
      const compiled = compileCustomFilterList(text);
      return {
        ...metaSub,
        lastUpdated: new Date().toISOString(),
        error: null,
        networkRules: compiled.networkRules,
        cosmeticGeneric: compiled.cosmeticGeneric,
        cosmeticDomains: compiled.cosmeticDomains,
      };
    } catch (err) {
      return { ...metaSub, error: err?.message ?? 'Fetch failed during sync/import' };
    }
  }));
}

async function handleMessage(message, sender) {
  switch (message?.type) {
    case 'GET_COSMETIC_RULES': {
      const hostname = message.hostname || (sender.url ? new URL(sender.url).hostname : null);
      const [settings, cosmeticIndex, subscriptions, sessionAllowlisted, quickFixes] = await Promise.all([
        getSettings(),
        loadCosmeticIndex(),
        getSubscriptions(),
        getSessionAllowlist(),
        getQuickFixesState(),
      ]);
      return resolveCosmeticSelectorsForHost(
        hostname,
        cosmeticIndex,
        mergeSessionIntoSettings(settings, sessionAllowlisted),
        subscriptions,
        quickFixes,
      );
    }

    case 'GET_PROCEDURAL_RULES': {
      const hostname = message.hostname || (sender.url ? new URL(sender.url).hostname : null);
      const [settings, proceduralIndex, sessionAllowlisted, quickFixes] = await Promise.all([
        getSettings(),
        loadProceduralIndex(),
        getSessionAllowlist(),
        getQuickFixesState(),
      ]);
      return resolveProceduralRulesForHost(
        hostname,
        proceduralIndex,
        mergeSessionIntoSettings(settings, sessionAllowlisted),
        quickFixes,
      );
    }

    case 'GET_TAB_INSPECTOR_DATA': {
      const tabId = typeof message.tabId === 'number' ? message.tabId : null;
      const rawHost = message.hostname || (tabId !== null ? tabHostMap.get(tabId) : null);
      const hostname = normalizeDomain(rawHost);
      const [settings, cosmeticIndex, proceduralIndex, subscriptions, sessionAllowlisted, quickFixes] = await Promise.all([
        getSettings(),
        loadCosmeticIndex(),
        loadProceduralIndex(),
        getSubscriptions(),
        getSessionAllowlist(),
        getQuickFixesState(),
      ]);
      const effectiveSettings = mergeSessionIntoSettings(settings, sessionAllowlisted);
      const cosmetic = hostname
        ? resolveCosmeticSelectorsForHost(hostname, cosmeticIndex, effectiveSettings, subscriptions, quickFixes)
        : { active: false, selectors: [] };
      const procedural = hostname
        ? resolveProceduralRulesForHost(hostname, proceduralIndex, effectiveSettings, quickFixes)
        : { active: false, rules: [] };
      return {
        capabilities: getCapabilities(),
        tabId,
        hostname,
        enabledGlobal: settings.enabledGlobal,
        siteAllowlisted: hostname ? isDomainInList(hostname, settings.allowlistedDomains) : false,
        siteSessionPaused: hostname ? isDomainInList(hostname, sessionAllowlisted) : false,
        sitePolicy: getSitePolicy(hostname, settings.sitePolicies),
        entries: tabId !== null ? (tabMatchedLogs.get(tabId) ?? []) : [],
        cosmetic: {
          active: cosmetic.active,
          selectors: cosmetic.selectors ?? [],
          customSelectors: hostname ? (settings.customCosmeticRules?.[hostname] ?? []) : [],
          proceduralCount: procedural.rules?.length ?? 0,
        },
      };
    }

    case 'GET_LAST_SECURITY_BLOCK': {
      const tabId = sender.tab?.id;
      return {
        block: typeof tabId === 'number' ? (lastSecurityBlockByTab.get(tabId) ?? null) : null,
      };
    }

    case 'ALLOW_SECURITY_SESSION_BYPASS': {
      const domain = normalizeDomain(message.hostname);
      if (!domain) throw new Error('Invalid hostname');
      const idMain = sessionBypassSeq;
      const idInit = sessionBypassSeq + 1;
      sessionBypassSeq += 2;

      await chrome.declarativeNetRequest.updateSessionRules({
        addRules: [
          {
            id: idMain,
            priority: RULE_PRIORITY.ALLOWLIST,
            action: { type: 'allow' },
            condition: {
              requestDomains: [domain],
              resourceTypes: ['main_frame', 'sub_frame'],
            },
          },
          {
            id: idInit,
            priority: RULE_PRIORITY.ALLOWLIST,
            action: { type: 'allowAllRequests' },
            condition: {
              requestDomains: [domain],
              resourceTypes: ['main_frame', 'sub_frame'],
            },
          },
        ],
      });
      return { bypassed: domain };
    }

    case 'RECORD_CLIENT_BLOCK': {
      const category = message.category === 'popups' ? 'popups' : 'dynamic';
      const url = typeof message.url === 'string' ? message.url : '';
      const tabId = sender.tab?.id;
      const tabHost = sender.url ? extractHostnameSafe(sender.url) : '';
      if (url) {
        recordMatchForStats(category, url);
        pushGlobalLog({
          timestamp: Date.now(),
          tabId: typeof tabId === 'number' ? tabId : -1,
          tabHost: tabHost || (typeof tabId === 'number' ? tabHostMap.get(tabId) : '') || 'page',
          url,
          requestHost: extractHostnameSafe(url),
          type: 'popup',
          ruleId: 0,
          rulesetId: category,
        });
      }
      if (typeof tabId === 'number' && tabId >= 0 && url) {
        const list = tabMatchedLogs.get(tabId) ?? [];
        list.unshift({
          timestamp: Date.now(),
          url,
          type: 'popup',
          ruleId: 0,
          rulesetId: category,
        });
        if (list.length > MAX_TAB_LOGS) list.length = MAX_TAB_LOGS;
        tabMatchedLogs.set(tabId, list);
        void syncTabBadge(tabId, list.length, latestSettingsSnapshot);
      }
      return { recorded: true };
    }

    case 'ADD_CUSTOM_NETWORK_RULE': {
      const rule = typeof message.rule === 'string' ? message.rule.trim() : '';
      if (!parseCustomNetworkRule(rule)) {
        throw new Error('Invalid custom network rule syntax');
      }
      const [next, subs] = await Promise.all([
        updateSettings((curr) => {
          if (curr.customNetworkRules.includes(rule)) return curr;
          return {
            ...curr,
            customNetworkRules: [...curr.customNetworkRules, rule],
          };
        }),
        getSubscriptions(),
      ]);
      await syncEverythingWithChrome(next, subs);
      maybeAutoSyncChrome(next, subs);
      return { added: rule, settings: next };
    }

    case 'CLEAR_GLOBAL_LOGS': {
      globalRecentLogs.length = 0;
      for (const port of loggerPorts) {
        try {
          port.postMessage({ type: 'LOGS_CLEARED' });
        } catch {
          loggerPorts.delete(port);
        }
      }
      return { cleared: true };
    }

    case 'GET_POPUP_STATE': {
      await flushStats();
      const [settings, activeTab, meta, stats, sessionAllowlisted] = await Promise.all([
        getSettings(),
        getActiveTabInfo(),
        loadMeta(),
        getStats(),
        getSessionAllowlist(),
      ]);
      const siteAllowlisted = activeTab.hostname
        ? isDomainInList(activeTab.hostname, settings.allowlistedDomains)
        : false;
      const siteSessionPaused = activeTab.hostname
        ? isDomainInList(activeTab.hostname, sessionAllowlisted)
        : false;
      const sitePolicy = activeTab.hostname
        ? getSitePolicy(activeTab.hostname, settings.sitePolicies)
        : getSitePolicy(null, settings.sitePolicies);
      const blockedCount = await getMatchedCountForTab(activeTab.tabId);
      const recentMatches = activeTab.tabId !== null
        ? (tabMatchedLogs.get(activeTab.tabId) ?? []).slice(0, 40)
        : [];
      const blockedHosts = [...new Set(
        (activeTab.tabId !== null ? (tabMatchedLogs.get(activeTab.tabId) ?? []) : [])
          .map((item) => extractHostnameSafe(item.url))
          .filter((h) => h && h !== activeTab.hostname),
      )];
      return {
        capabilities: getCapabilities(),
        settings,
        activeTab,
        siteAllowlisted,
        siteSessionPaused,
        sitePolicy,
        siteMatrix: activeTab.hostname ? (settings.hostMatrix?.[activeTab.hostname] ?? {}) : {},
        blockedHosts,
        blockedCount,
        recentMatches,
        meta,
        stats,
      };
    }

    case 'SET_HOST_MATRIX_RULE': {
      const siteHost = normalizeDomain(message.hostname);
      const tpHost = normalizeDomain(message.targetHost);
      const mode = message.mode;
      if (!siteHost || !tpHost || !['block', 'allow', 'neutral'].includes(mode)) {
        throw new Error('Invalid host matrix parameters');
      }
      const [next, subs] = await Promise.all([
        updateSettings((curr) => {
          const nextMatrix = { ...(curr.hostMatrix || {}) };
          const siteTargets = { ...(nextMatrix[siteHost] || {}) };
          if (mode === 'neutral') {
            delete siteTargets[tpHost];
          } else {
            siteTargets[tpHost] = mode;
          }
          if (Object.keys(siteTargets).length > 0) {
            nextMatrix[siteHost] = siteTargets;
          } else {
            delete nextMatrix[siteHost];
          }
          return { ...curr, hostMatrix: nextMatrix };
        }),
        getSubscriptions(),
      ]);
      await syncEverythingWithChrome(next, subs);
      maybeAutoSyncChrome(next, subs);
      return {
        settings: next,
        siteMatrix: next.hostMatrix?.[siteHost] ?? {},
      };
    }

    case 'CLEAR_HOST_MATRIX': {
      const siteHost = normalizeDomain(message.hostname);
      if (!siteHost) throw new Error('Invalid hostname');
      const [next, subs] = await Promise.all([
        updateSettings((curr) => {
          const nextMatrix = { ...(curr.hostMatrix || {}) };
          delete nextMatrix[siteHost];
          return { ...curr, hostMatrix: nextMatrix };
        }),
        getSubscriptions(),
      ]);
      await syncEverythingWithChrome(next, subs);
      maybeAutoSyncChrome(next, subs);
      return { settings: next };
    }

    case 'SYNC_QUICK_FIXES': {
      await refreshQuickFixesNow();
      return buildOptionsPayload();
    }

    case 'TOGGLE_SESSION_ALLOWLIST': {
      return toggleSessionAllowlist(message.hostname);
    }

    case 'TOGGLE_SITE_POLICY': {
      const domain = normalizeDomain(message.hostname);
      const key = message.policyKey;
      if (!domain || !SITE_POLICY_KEYS.includes(key)) {
        throw new Error('Invalid site policy parameters');
      }
      const [next, subs] = await Promise.all([
        updateSettings((curr) => {
          const nextPolicies = { ...(curr.sitePolicies || {}) };
          const currentHostPolicy = { ...(nextPolicies[domain] || {}) };
          const targetVal = typeof message.enabled === 'boolean'
            ? message.enabled
            : !currentHostPolicy[key];
          if (targetVal) {
            currentHostPolicy[key] = true;
          } else {
            delete currentHostPolicy[key];
          }
          if (Object.keys(currentHostPolicy).length > 0) {
            nextPolicies[domain] = currentHostPolicy;
          } else {
            delete nextPolicies[domain];
          }
          return { ...curr, sitePolicies: nextPolicies };
        }),
        getSubscriptions(),
      ]);
      await syncEverythingWithChrome(next, subs);
      maybeAutoSyncChrome(next, subs);
      return {
        settings: next,
        sitePolicy: getSitePolicy(domain, next.sitePolicies),
      };
    }

    case 'CLEAR_SITE_POLICY': {
      const domain = normalizeDomain(message.hostname);
      if (!domain) throw new Error('Invalid hostname');
      const [next, subs] = await Promise.all([
        updateSettings((curr) => {
          const nextPolicies = { ...(curr.sitePolicies || {}) };
          delete nextPolicies[domain];
          return { ...curr, sitePolicies: nextPolicies };
        }),
        getSubscriptions(),
      ]);
      await syncEverythingWithChrome(next, subs);
      maybeAutoSyncChrome(next, subs);
      return { settings: next };
    }

    case 'TOGGLE_GLOBAL': {
      const [next, subs] = await Promise.all([
        updateSettings((curr) => ({
          ...curr,
          enabledGlobal: typeof message.enabled === 'boolean' ? message.enabled : !curr.enabledGlobal,
        })),
        getSubscriptions(),
      ]);
      await configureBadge(next);
      await syncEverythingWithChrome(next, subs);
      await syncSubscriptionAlarm(next);
      maybeAutoSyncChrome(next, subs);
      return { settings: next };
    }

    case 'TOGGLE_RULESET': {
      const key = message.ruleset;
      if (!['ads', 'privacy', 'annoyances', 'security'].includes(key)) {
        throw new Error(`Unknown ruleset key: ${key}`);
      }
      const [next, subs] = await Promise.all([
        updateSettings((curr) => ({
          ...curr,
          enabledRulesets: {
            ...curr.enabledRulesets,
            [key]: typeof message.enabled === 'boolean' ? message.enabled : !curr.enabledRulesets[key],
          },
        })),
        getSubscriptions(),
      ]);
      await syncEverythingWithChrome(next, subs);
      maybeAutoSyncChrome(next, subs);
      return { settings: next };
    }

    case 'TOGGLE_SITE_ALLOWLIST': {
      return togglePermanentAllowlist(message.hostname);
    }

    case 'ADD_CUSTOM_COSMETIC_RULE': {
      const host = normalizeDomain(message.hostname);
      const selector = typeof message.selector === 'string' ? message.selector.trim() : '';
      if (!host || !selector) throw new Error('Invalid domain or CSS selector');

      const [next, subs] = await Promise.all([
        updateSettings((curr) => {
          const existing = curr.customCosmeticRules[host] ?? [];
          if (existing.includes(selector)) return curr;
          return {
            ...curr,
            customCosmeticRules: {
              ...curr.customCosmeticRules,
              [host]: [...existing, selector],
            },
          };
        }),
        getSubscriptions(),
      ]);
      maybeAutoSyncChrome(next, subs);
      return { settings: next };
    }

    case 'REMOVE_CUSTOM_COSMETIC_RULE': {
      const host = normalizeDomain(message.hostname);
      const selector = typeof message.selector === 'string' ? message.selector.trim() : '';
      const [next, subs] = await Promise.all([
        updateSettings((curr) => {
          const existing = curr.customCosmeticRules[host] ?? [];
          const filtered = existing.filter((s) => s !== selector);
          const nextCosmetic = { ...curr.customCosmeticRules };
          if (filtered.length > 0) {
            nextCosmetic[host] = filtered;
          } else {
            delete nextCosmetic[host];
          }
          return { ...curr, customCosmeticRules: nextCosmetic };
        }),
        getSubscriptions(),
      ]);
      maybeAutoSyncChrome(next, subs);
      return { settings: next };
    }

    case 'SAVE_OPTIONS': {
      const [next, subs] = await Promise.all([
        saveSettings(message.settings),
        getSubscriptions(),
      ]);
      await syncEverythingWithChrome(next, subs);
      await configureBadge(next);
      await syncSubscriptionAlarm(next);
      maybeAutoSyncChrome(next, subs);
      return { settings: next };
    }

    case 'GET_OPTIONS_DATA': {
      return buildOptionsPayload();
    }

    case 'ADD_SUBSCRIPTION': {
      const rawUrl = typeof message.url === 'string' ? message.url.trim() : '';
      let parsedUrl;
      try {
        parsedUrl = new URL(rawUrl);
      } catch {
        throw new Error('Invalid filter list URL');
      }
      if (!['https:', 'http:'].includes(parsedUrl.protocol)) {
        throw new Error('Only http/https filter list URLs are supported');
      }

      const [existingSubs, settings] = await Promise.all([getSubscriptions(), getSettings()]);
      if (existingSubs.some((s) => s.url === parsedUrl.toString())) {
        throw new Error('This filter list URL is already subscribed');
      }

      const text = await fetchSubscriptionText(parsedUrl.toString());
      const compiled = compileCustomFilterList(text);
      const newSub = {
        id: `sub_${Date.now()}`,
        name: (typeof message.name === 'string' && message.name.trim()) || parsedUrl.hostname,
        url: parsedUrl.toString(),
        enabled: true,
        lastUpdated: new Date().toISOString(),
        error: null,
        networkRules: compiled.networkRules,
        cosmeticGeneric: compiled.cosmeticGeneric,
        cosmeticDomains: compiled.cosmeticDomains,
      };

      const saved = await saveSubscriptions([...existingSubs, newSub]);
      await syncEverythingWithChrome(settings, saved);
      maybeAutoSyncChrome(settings, saved);
      return buildOptionsPayload();
    }

    case 'TOGGLE_SUBSCRIPTION': {
      const [subs, settings] = await Promise.all([getSubscriptions(), getSettings()]);
      const nextSubs = subs.map((s) => (
        s.id === message.id
          ? { ...s, enabled: typeof message.enabled === 'boolean' ? message.enabled : !s.enabled }
          : s
      ));
      const saved = await saveSubscriptions(nextSubs);
      await syncEverythingWithChrome(settings, saved);
      maybeAutoSyncChrome(settings, saved);
      return buildOptionsPayload();
    }

    case 'REFRESH_SUBSCRIPTION': {
      await refreshEnabledSubscriptions(message.id || null);
      if (!message.id) {
        await chrome.storage.local.set({ [AUTO_UPDATE_KEY]: new Date().toISOString() });
      }
      return buildOptionsPayload();
    }

    case 'REMOVE_SUBSCRIPTION': {
      const [subs, settings] = await Promise.all([getSubscriptions(), getSettings()]);
      const saved = await saveSubscriptions(subs.filter((s) => s.id !== message.id));
      await syncEverythingWithChrome(settings, saved);
      maybeAutoSyncChrome(settings, saved);
      return buildOptionsPayload();
    }

    case 'RESET_STATS': {
      pendingStatsTotal = 0;
      for (const k of Object.keys(pendingRulesetDeltas)) pendingRulesetDeltas[k] = 0;
      pendingDomainDeltas.clear();
      const stats = await resetStats();
      return { stats };
    }

    case 'EXPORT_BACKUP': {
      const [settings, subs] = await Promise.all([getSettings(), getSubscriptions()]);
      return {
        backup: {
          version: 1,
          exportedAt: new Date().toISOString(),
          settings,
          subscriptions: subs.map((s) => ({
            id: s.id,
            name: s.name,
            url: s.url,
            enabled: s.enabled,
          })),
        },
      };
    }

    case 'IMPORT_BACKUP': {
      const payload = message.backup;
      if (!payload || typeof payload !== 'object' || !payload.settings) {
        throw new Error('Invalid Shadow Blocker backup JSON');
      }
      const nextSettings = await saveSettings(payload.settings);
      let nextSubs = await getSubscriptions();

      if (Array.isArray(payload.subscriptions)) {
        const merged = await mergeImportedSubscriptions(payload.subscriptions, nextSubs);
        nextSubs = await saveSubscriptions(merged);
      }

      await syncEverythingWithChrome(nextSettings, nextSubs);
      await configureBadge(nextSettings);
      await syncSubscriptionAlarm(nextSettings);
      return buildOptionsPayload();
    }

    case 'SYNC_PUSH_CHROME': {
      const [settings, subs] = await Promise.all([getSettings(), getSubscriptions()]);
      await pushToChromeSync(settings, subs);
      return buildOptionsPayload();
    }

    case 'SYNC_PULL_CHROME': {
      const decoded = await pullFromChromeSync();
      const existingSubs = await getSubscriptions();
      const mergedSubs = await mergeImportedSubscriptions(decoded.subscriptions, existingSubs);
      const [nextSettings, savedSubs] = await Promise.all([
        saveSettings(decoded.settings),
        saveSubscriptions(mergedSubs),
      ]);
      await syncEverythingWithChrome(nextSettings, savedSubs);
      await configureBadge(nextSettings);
      await syncSubscriptionAlarm(nextSettings);
      return buildOptionsPayload();
    }

    case 'RESET_ALL_SETTINGS': {
      await saveSessionAllowlist([]);
      const [nextSettings, nextSubs] = await Promise.all([
        saveSettings(DEFAULT_SETTINGS),
        saveSubscriptions([]),
      ]);
      await syncEverythingWithChrome(nextSettings, nextSubs);
      await configureBadge(nextSettings);
      await syncSubscriptionAlarm(nextSettings);
      return buildOptionsPayload();
    }

    case 'VALIDATE_CUSTOM_RULE': {
      const parsed = parseCustomNetworkRule(message.rule);
      return { valid: Boolean(parsed), parsed };
    }

    case 'TEST_URL_MATCH': {
      return testUrlMatchOutcome({
        url: message.url,
        type: message.resourceType || 'script',
        initiator: message.initiator || undefined,
      });
    }

    default:
      return { error: `Unhandled message type: ${message?.type}` };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((err) => sendResponse({ ok: false, error: err?.message ?? String(err) }));
  return true;
});

if (chrome.contextMenus?.onClicked) {
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (!tab?.id || !tab?.url || !/^https?:\/\//i.test(tab.url)) return;
    if (info.menuItemId === 'shadow-pick-element') {
      void chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['src/content/picker.js'],
      });
    } else if (info.menuItemId === 'shadow-zap-element') {
      void chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['src/content/zapper.js'],
      });
    } else if (info.menuItemId === 'shadow-pause-once') {
      const host = extractHostnameSafe(tab.url);
      if (host) {
        void toggleSessionAllowlist(host).then(() => chrome.tabs.reload(tab.id));
      }
    } else if (info.menuItemId === 'shadow-toggle-site') {
      const host = extractHostnameSafe(tab.url);
      if (host) {
        void togglePermanentAllowlist(host).then(() => chrome.tabs.reload(tab.id));
      }
    }
  });
}

if (chrome.commands?.onCommand) {
  chrome.commands.onCommand.addListener((command) => {
    void getActiveTabInfo().then((activeTab) => {
      if (!activeTab?.tabId) return;
      if (command === 'launch-zapper') {
        void chrome.scripting.executeScript({
          target: { tabId: activeTab.tabId },
          files: ['src/content/zapper.js'],
        });
      } else if (command === 'launch-picker') {
        void chrome.scripting.executeScript({
          target: { tabId: activeTab.tabId },
          files: ['src/content/picker.js'],
        });
      } else if (command === 'toggle-site-pause' && activeTab.hostname) {
        void togglePermanentAllowlist(activeTab.hostname).then(() => chrome.tabs.reload(activeTab.tabId));
      }
    });
  });
}
