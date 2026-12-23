/**
 * Root runtime fallback for development / Node tests.
 * `build/pack-dist.mjs` overwrites `src/platform/target.js` directly with
 * `chrome/platform.js` or `firefox/platform.js` inside each built `dist/<target>/`.
 */
import * as chromePlatform from '../../chrome/platform.js';
import * as firefoxPlatform from '../../firefox/platform.js';

function selectRuntimePlatform() {
  const isFirefox =
    typeof globalThis.browser?.runtime?.getBrowserInfo === 'function' ||
    (typeof navigator !== 'undefined' && /Firefox\//i.test(navigator.userAgent || ''));
  return isFirefox ? firefoxPlatform : chromePlatform;
}

const active = selectRuntimePlatform();

export const PLATFORM_ID = active.PLATFORM_ID;
export const PLATFORM_LABEL = active.PLATFORM_LABEL;
export const DEFAULT_MAX_DYNAMIC_RULES = active.DEFAULT_MAX_DYNAMIC_RULES;
export const UNSUPPORTED_DNR_RESOURCE_TYPES = active.UNSUPPORTED_DNR_RESOURCE_TYPES ?? [];
export const detectCapabilities = active.detectCapabilities;
export const applyWebRtcPolicy = active.applyWebRtcPolicy;
export const applyJsSiteBlocking = active.applyJsSiteBlocking;
export const syncExtensionActionOptions = active.syncExtensionActionOptions;
export const testUrlMatchOutcome = active.testUrlMatchOutcome;
export const getMatchedRulesCountForTab = active.getMatchedRulesCountForTab;
export const registerDnrDebugListener = active.registerDnrDebugListener;
export const syncTabBadge = active.syncTabBadge;
