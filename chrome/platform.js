export const PLATFORM_ID = 'chrome';
export const PLATFORM_LABEL = 'Google Chrome';
export const DEFAULT_MAX_DYNAMIC_RULES = 30000;
export const MAX_STATIC_RULES_TOTAL = 330000;
export const UNSUPPORTED_DNR_RESOURCE_TYPES = [];

async function callCompat(ext, targetObj, method, ...args) {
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
      const maybePromise = fn.call(targetObj, ...args, (res) => finish(res));
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(finish, () => finish(undefined));
      }
    } catch {
      finish(undefined);
    }
  });
}

export function detectCapabilities(ext = globalThis.chrome) {
  const dnr = ext?.declarativeNetRequest;
  return {
    platform: PLATFORM_ID,
    platformLabel: PLATFORM_LABEL,
    jsSiteBlocking: Boolean(ext?.contentSettings?.javascript),
    webrtcPrivacy: Boolean(ext?.privacy?.network?.webRTCIPHandlingPolicy),
    dnrDebugFeedback: Boolean(dnr?.onRuleMatchedDebug),
    dnrMatchTester: typeof dnr?.testMatchOutcome === 'function',
    dnrMatchedRulesApi: typeof dnr?.getMatchedRules === 'function',
    dnrStaticCountApi: typeof dnr?.getAvailableStaticRuleCount === 'function',
    dnrActionBadgeApi: typeof dnr?.setExtensionActionOptions === 'function',
    chromeSync: Boolean(ext?.storage?.sync),
    storageSession: Boolean(ext?.storage?.session),
    maxDynamicRulesDefault: dnr?.MAX_NUMBER_OF_DYNAMIC_RULES ?? DEFAULT_MAX_DYNAMIC_RULES,
    guaranteedStaticRulesDefault: dnr?.GUARANTEED_MINIMUM_STATIC_RULES ?? 30000,
    unsupportedDnrResourceTypes: UNSUPPORTED_DNR_RESOURCE_TYPES,
    jsSiteBlockingNote: ext?.contentSettings?.javascript
      ? ''
      : 'Per-site JavaScript blocking requires contentSettings permission.',
    dnrFeedbackNote: dnr?.onRuleMatchedDebug
      ? ''
      : 'Real-time DNR request logs and URL Match Tester require the Chrome Developer Mode build (declarativeNetRequestFeedback).',
  };
}

export async function applyWebRtcPolicy(ext, blockWebRtc) {
  const api = ext?.privacy?.network?.webRTCIPHandlingPolicy;
  if (!api) return { supported: false };
  if (blockWebRtc) {
    await callCompat(ext, api, 'set', { value: 'disable_non_proxied_udp' });
  } else {
    await callCompat(ext, api, 'clear', {});
  }
  return { supported: true, enabled: Boolean(blockWebRtc) };
}

export async function applyJsSiteBlocking(ext, blockedHosts = []) {
  const jsApi = ext?.contentSettings?.javascript;
  if (!jsApi) return { supported: false };
  await callCompat(ext, jsApi, 'clear', {});
  for (const host of blockedHosts) {
    const patterns = host.includes('.') ? [`*://${host}/*`, `*://*.${host}/*`] : [`*://${host}/*`];
    for (const primaryPattern of patterns) {
      await callCompat(ext, jsApi, 'set', { primaryPattern, setting: 'block' });
    }
  }
  return { supported: true, count: blockedHosts.length };
}

export async function syncExtensionActionOptions(ext, showBadge) {
  const fn = ext?.declarativeNetRequest?.setExtensionActionOptions;
  if (typeof fn !== 'function') return { supported: false };
  await fn.call(ext.declarativeNetRequest, { displayActionCountAsBadgeText: Boolean(showBadge) });
  return { supported: true };
}

export async function testUrlMatchOutcome(ext, params) {
  const fn = ext?.declarativeNetRequest?.testMatchOutcome;
  if (typeof fn !== 'function') {
    return {
      supported: false,
      matchedRules: [],
      reason: 'URL Match Tester is available only in Chrome Developer Mode builds (requires declarativeNetRequestFeedback).',
    };
  }
  const outcome = await fn.call(ext.declarativeNetRequest, params);
  return {
    supported: true,
    matchedRules: outcome?.matchedRules ?? [],
  };
}

export async function getMatchedRulesCountForTab(ext, tabId) {
  const fn = ext?.declarativeNetRequest?.getMatchedRules;
  if (typeof fn !== 'function') return null;
  const res = await fn.call(ext.declarativeNetRequest, { tabId });
  return Array.isArray(res?.rulesMatchedInfo) ? res.rulesMatchedInfo.length : 0;
}

export function registerDnrDebugListener(ext, listener) {
  const api = ext?.declarativeNetRequest?.onRuleMatchedDebug;
  if (!api || typeof api.addListener !== 'function') return false;
  api.addListener(listener);
  return true;
}

export async function syncTabBadge() {
  return false;
}
