import {
  getDomainHierarchy,
  getSettings,
  isDomainInList,
  normalizeDomain,
  saveSettings,
  updateSettings,
} from './storage.js';
import {
  parseCustomNetworkRule,
  syncAllRulesWithChrome,
} from './dynamic-rules.js';
import { resolveCosmeticSelectorsForHost } from './cosmetic-resolver.js';

const MAX_TAB_LOGS = 120;
const tabMatchedLogs = new Map(); // tabId -> Array<MatchedEntry>
let cachedCosmeticIndex = null;
let cachedMeta = null;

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
  try {
    await chrome.declarativeNetRequest.setExtensionActionOptions({
      displayActionCountAsBadgeText: Boolean(settings.enabledGlobal),
    });
    await chrome.action.setBadgeBackgroundColor({
      color: settings.enabledGlobal ? '#4f46e5' : '#64748b',
    });
    if (!settings.enabledGlobal) {
      await chrome.action.setBadgeText({ text: 'OFF' });
    } else {
      await chrome.action.setBadgeText({ text: '' });
    }
  } catch (err) {
    console.warn('Badge config warning:', err);
  }
}

async function initializeExtension() {
  const settings = await getSettings();
  await syncAllRulesWithChrome(settings);
  await configureBadge(settings);
}

chrome.runtime.onInstalled.addListener(() => {
  void initializeExtension();
});

chrome.runtime.onStartup.addListener(() => {
  void initializeExtension();
});

// Developer-Mode telemetry via declarativeNetRequestFeedback
if (chrome.declarativeNetRequest?.onRuleMatchedDebug) {
  chrome.declarativeNetRequest.onRuleMatchedDebug.addListener((info) => {
    const tabId = info.request?.tabId;
    if (typeof tabId !== 'number' || tabId < 0) return;

    const list = tabMatchedLogs.get(tabId) ?? [];
    list.unshift({
      timestamp: Date.now(),
      url: info.request.url,
      type: info.request.type,
      ruleId: info.rule.ruleId,
      rulesetId: info.rule.rulesetId,
    });
    if (list.length > MAX_TAB_LOGS) {
      list.length = MAX_TAB_LOGS;
    }
    tabMatchedLogs.set(tabId, list);
  });
}

chrome.tabs.onRemoved.addListener((tabId) => {
  tabMatchedLogs.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading' && changeInfo.url) {
    tabMatchedLogs.delete(tabId);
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
    const { rulesMatchedInfo } = await chrome.declarativeNetRequest.getMatchedRules({ tabId });
    return rulesMatchedInfo.length;
  } catch {
    return (tabMatchedLogs.get(tabId) ?? []).length;
  }
}

async function handleMessage(message, sender) {
  switch (message?.type) {
    case 'GET_COSMETIC_RULES': {
      const hostname = message.hostname || (sender.url ? new URL(sender.url).hostname : null);
      const [settings, cosmeticIndex] = await Promise.all([getSettings(), loadCosmeticIndex()]);
      return resolveCosmeticSelectorsForHost(hostname, cosmeticIndex, settings);
    }

    case 'GET_POPUP_STATE': {
      const [settings, activeTab, meta] = await Promise.all([
        getSettings(),
        getActiveTabInfo(),
        loadMeta(),
      ]);
      const siteAllowlisted = activeTab.hostname
        ? isDomainInList(activeTab.hostname, settings.allowlistedDomains)
        : false;
      const blockedCount = await getMatchedCountForTab(activeTab.tabId);
      const recentMatches = activeTab.tabId !== null
        ? (tabMatchedLogs.get(activeTab.tabId) ?? []).slice(0, 40)
        : [];
      return {
        settings,
        activeTab,
        siteAllowlisted,
        blockedCount,
        recentMatches,
        meta,
      };
    }

    case 'TOGGLE_GLOBAL': {
      const next = await updateSettings((curr) => ({
        ...curr,
        enabledGlobal: typeof message.enabled === 'boolean' ? message.enabled : !curr.enabledGlobal,
      }));
      await syncAllRulesWithChrome(next);
      await configureBadge(next);
      return { settings: next };
    }

    case 'TOGGLE_RULESET': {
      const key = message.ruleset;
      if (!['ads', 'privacy', 'annoyances'].includes(key)) {
        throw new Error(`Unknown ruleset key: ${key}`);
      }
      const next = await updateSettings((curr) => ({
        ...curr,
        enabledRulesets: {
          ...curr.enabledRulesets,
          [key]: typeof message.enabled === 'boolean' ? message.enabled : !curr.enabledRulesets[key],
        },
      }));
      await syncAllRulesWithChrome(next);
      return { settings: next };
    }

    case 'TOGGLE_SITE_ALLOWLIST': {
      const domain = normalizeDomain(message.hostname);
      if (!domain) throw new Error('Invalid hostname');
      const next = await updateSettings((curr) => {
        const alreadyPaused = isDomainInList(domain, curr.allowlistedDomains);
        let allowlistedDomains;
        if (alreadyPaused) {
          const hierarchy = new Set(getDomainHierarchy(domain));
          allowlistedDomains = curr.allowlistedDomains.filter((d) => !hierarchy.has(d));
        } else {
          allowlistedDomains = [...curr.allowlistedDomains, domain];
        }
        return { ...curr, allowlistedDomains };
      });
      await syncAllRulesWithChrome(next);
      return {
        settings: next,
        siteAllowlisted: isDomainInList(domain, next.allowlistedDomains),
      };
    }

    case 'ADD_CUSTOM_COSMETIC_RULE': {
      const host = normalizeDomain(message.hostname);
      const selector = typeof message.selector === 'string' ? message.selector.trim() : '';
      if (!host || !selector) throw new Error('Invalid cosmetic rule payload');

      const next = await updateSettings((curr) => {
        const existing = curr.customCosmeticRules[host] ?? [];
        if (existing.includes(selector)) return curr;
        return {
          ...curr,
          customCosmeticRules: {
            ...curr.customCosmeticRules,
            [host]: [...existing, selector],
          },
        };
      });
      return { settings: next };
    }

    case 'REMOVE_CUSTOM_COSMETIC_RULE': {
      const host = normalizeDomain(message.hostname);
      const selector = typeof message.selector === 'string' ? message.selector.trim() : '';
      const next = await updateSettings((curr) => {
        const existing = curr.customCosmeticRules[host] ?? [];
        const filtered = existing.filter((s) => s !== selector);
        const nextCosmetic = { ...curr.customCosmeticRules };
        if (filtered.length > 0) {
          nextCosmetic[host] = filtered;
        } else {
          delete nextCosmetic[host];
        }
        return { ...curr, customCosmeticRules: nextCosmetic };
      });
      return { settings: next };
    }

    case 'SAVE_OPTIONS': {
      const next = await saveSettings(message.settings);
      await syncAllRulesWithChrome(next);
      await configureBadge(next);
      return { settings: next };
    }

    case 'GET_OPTIONS_DATA': {
      const [settings, meta, availableStaticRules, dynamicRules, enabledRulesets] = await Promise.all([
        getSettings(),
        loadMeta(),
        chrome.declarativeNetRequest.getAvailableStaticRuleCount(),
        chrome.declarativeNetRequest.getDynamicRules(),
        chrome.declarativeNetRequest.getEnabledRulesets(),
      ]);
      return {
        settings,
        meta,
        quotas: {
          availableStaticRules,
          dynamicRulesCount: dynamicRules.length,
          maxDynamicRules: chrome.declarativeNetRequest.MAX_NUMBER_OF_DYNAMIC_RULES ?? 30000,
          guaranteedStaticRules: chrome.declarativeNetRequest.GUARANTEED_MINIMUM_STATIC_RULES ?? 30000,
          enabledRulesets,
        },
      };
    }

    case 'VALIDATE_CUSTOM_RULE': {
      const parsed = parseCustomNetworkRule(message.rule);
      return { valid: Boolean(parsed), parsed };
    }

    case 'TEST_URL_MATCH': {
      const outcome = await chrome.declarativeNetRequest.testMatchOutcome({
        url: message.url,
        type: message.resourceType || 'script',
        initiator: message.initiator || undefined,
      });
      return { matchedRules: outcome.matchedRules ?? [] };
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
