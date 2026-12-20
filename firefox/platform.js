export const PLATFORM_ID = 'firefox';
export const PLATFORM_LABEL = 'Mozilla Firefox';
export const DEFAULT_MAX_DYNAMIC_RULES = 5000;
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
      // browser.privacy returns a Promise when given 1 arg; chrome.privacy accepts callback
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
  return {
    platform: PLATFORM_ID,
    platformLabel: PLATFORM_LABEL,
    jsSiteBlocking: false,
    webrtcPrivacy: Boolean(ext?.privacy?.network?.webRTCIPHandlingPolicy),
    dnrDebugFeedback: false,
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
    dnrFeedbackNote: 'Real-time DNR network rule logging and match-testing are Chrome-only APIs; popup/popunder blocking and DOM cosmetic auditing remain active.',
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

export function registerDnrDebugListener() {
  return false;
}
