import * as target from './target.js';

export function getExt() {
  return globalThis.chrome ?? globalThis.browser;
}

export function getPlatformId() {
  return target.PLATFORM_ID;
}

export function getPlatformLabel() {
  return target.PLATFORM_LABEL;
}

export function getCapabilities(ext = getExt()) {
  return target.detectCapabilities(ext);
}

export async function applyWebRtcPolicy(blockWebRtc, ext = getExt()) {
  return target.applyWebRtcPolicy(ext, blockWebRtc);
}

export async function applyJsSiteBlocking(blockedHosts = [], ext = getExt()) {
  return target.applyJsSiteBlocking(ext, blockedHosts);
}

export async function syncExtensionActionOptions(showBadge, ext = getExt()) {
  return target.syncExtensionActionOptions(ext, showBadge);
}

export async function testUrlMatchOutcome(params, ext = getExt()) {
  return target.testUrlMatchOutcome(ext, params);
}

export async function getMatchedRulesCountForTab(tabId, ext = getExt()) {
  return target.getMatchedRulesCountForTab(ext, tabId);
}

export function registerDnrDebugListener(listener, ext = getExt()) {
  return target.registerDnrDebugListener(ext, listener);
}

export async function syncTabBadge(tabId, count, settings, ext = getExt()) {
  return target.syncTabBadge(ext, tabId, count, settings);
}
