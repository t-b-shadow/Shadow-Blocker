import {
  DEFAULT_FEATURES,
  getDomainHierarchy,
  getSitePolicy,
  isDomainInList,
  normalizeDomain,
} from './storage.js';
import { parseProceduralSelector } from './procedural-parser.js';

/**
 * Resolves active cosmetic CSS selectors, inline :style rules, YouTube live
 * quick-fix hints, and feature flags for a hostname.
 */
export function resolveCosmeticSelectorsForHost(
  hostname,
  cosmeticIndex,
  settings,
  subscriptions = [],
  quickFixes = null,
) {
  const features = settings.features ?? DEFAULT_FEATURES;
  const host = normalizeDomain(hostname);
  if (!host || !settings.enabledGlobal || isDomainInList(host, settings.allowlistedDomains)) {
    return {
      active: false,
      selectors: [],
      styleRules: [],
      adsEnabled: false,
      annoyancesEnabled: false,
      youtubeShield: false,
      youtubeAutoSkip: false,
      unlockCookieScroll: false,
      proceduralCosmetic: false,
      popupBlocker: false,
      blockNotifications: false,
      distractionControl: false,
      blockFloatingVideos: false,
      unwrapBounceLinks: false,
      ytHints: null,
    };
  }

  const sitePolicy = getSitePolicy(host, settings.sitePolicies);
  const cosmeticAllowed = !sitePolicy.noCosmetic;
  const hierarchy = getDomainHierarchy(host);
  const exceptions = new Set();
  const selectors = new Set();
  const styleRules = [];

  if (cosmeticAllowed) {
    const domainsMap = cosmeticIndex?.domains ?? {};
    for (const candidate of hierarchy) {
      const entry = domainsMap[candidate];
      if (!entry) continue;
      for (const ex of entry.exceptions ?? []) {
        exceptions.add(ex);
      }
      if (settings.enabledRulesets.ads) {
        for (const sel of entry.ads ?? []) {
          selectors.add(sel);
        }
      }
      if (settings.enabledRulesets.annoyances) {
        for (const sel of entry.annoyances ?? []) {
          selectors.add(sel);
        }
      }
    }

    const conditional = cosmeticIndex?.conditionalGeneric ?? {};
    if (settings.enabledRulesets.ads) {
      for (const item of conditional.ads ?? []) {
        if (!isDomainInList(host, item.excludedDomains)) {
          selectors.add(item.selector);
        }
      }
    }
    if (settings.enabledRulesets.annoyances) {
      for (const item of conditional.annoyances ?? []) {
        if (!isDomainInList(host, item.excludedDomains)) {
          selectors.add(item.selector);
        }
      }
    }

    for (const sub of subscriptions) {
      if (!sub?.enabled) continue;
      for (const sel of sub.cosmeticGeneric ?? []) {
        selectors.add(sel);
      }
      for (const candidate of hierarchy) {
        const subEntry = sub.cosmeticDomains?.[candidate];
        if (!subEntry) continue;
        for (const ex of subEntry.exceptions ?? []) {
          exceptions.add(ex);
        }
        for (const sel of subEntry.hide ?? []) {
          selectors.add(sel);
        }
      }
    }

    if (features.autoSyncQuickFixes !== false && quickFixes) {
      for (const sel of quickFixes.cosmeticGeneric ?? []) {
        selectors.add(sel);
      }
      for (const candidate of hierarchy) {
        const qEntry = quickFixes.cosmeticDomains?.[candidate];
        if (!qEntry) continue;
        for (const ex of qEntry.exceptions ?? []) {
          exceptions.add(ex);
        }
        for (const sel of qEntry.hide ?? []) {
          selectors.add(sel);
        }
      }
    }

    for (const ex of exceptions) {
      selectors.delete(ex);
    }

    for (const candidate of hierarchy) {
      for (const sel of settings.customCosmeticRules[candidate] ?? []) {
        const parsedExt = parseProceduralSelector(sel);
        if (!parsedExt) {
          selectors.add(sel);
        } else if (parsedExt.ops.length === 1 && parsedExt.ops[0].type === 'style') {
          styleRules.push({
            selector: parsedExt.baseSelector,
            cssText: parsedExt.ops[0].cssText,
          });
        }
      }
    }
  }

  return {
    active: true,
    adsEnabled: Boolean(settings.enabledRulesets.ads),
    annoyancesEnabled: Boolean(cosmeticAllowed && settings.enabledRulesets.annoyances),
    youtubeShield: Boolean(settings.enabledRulesets.ads && features.youtubeShield !== false),
    youtubeAutoSkip: Boolean(settings.enabledRulesets.ads && features.youtubeAutoSkip !== false),
    unlockCookieScroll: Boolean(
      cosmeticAllowed && settings.enabledRulesets.annoyances && features.unlockCookieScroll !== false,
    ),
    proceduralCosmetic: Boolean(cosmeticAllowed && features.proceduralCosmetic !== false),
    popupBlocker: Boolean(!sitePolicy.noPopups && features.popupBlocker !== false),
    blockNotifications: Boolean(features.blockNotifications !== false),
    distractionControl: Boolean(
      cosmeticAllowed && settings.enabledRulesets.annoyances && features.distractionControl !== false,
    ),
    blockFloatingVideos: Boolean(
      cosmeticAllowed && settings.enabledRulesets.annoyances && features.blockFloatingVideos !== false,
    ),
    unwrapBounceLinks: Boolean(features.unwrapBounceLinks !== false),
    ytHints: features.autoSyncQuickFixes !== false ? (quickFixes?.ytHints ?? null) : null,
    styleRules,
    selectors: [...selectors],
  };
}

/**
 * Resolves compiled procedural cosmetic rules (`:has-text`, `:upward`, `:remove`,
 * `:style`, `:remove-attr`) plus user custom extended rules & live quick fixes
 * for a given hostname.
 */
export function resolveProceduralRulesForHost(hostname, proceduralIndex, settings, quickFixes = null) {
  const features = settings.features ?? DEFAULT_FEATURES;
  const host = normalizeDomain(hostname);
  if (
    !host ||
    !settings.enabledGlobal ||
    features.proceduralCosmetic === false ||
    (!settings.enabledRulesets.ads && !settings.enabledRulesets.annoyances) ||
    isDomainInList(host, settings.allowlistedDomains)
  ) {
    return { active: false, rules: [] };
  }

  const sitePolicy = getSitePolicy(host, settings.sitePolicies);
  if (sitePolicy.noCosmetic) {
    return { active: false, rules: [] };
  }

  const hierarchy = getDomainHierarchy(host);
  const rules = [...(proceduralIndex?.generic ?? [])];
  const domainsMap = proceduralIndex?.domains ?? {};

  for (const candidate of hierarchy) {
    const list = domainsMap[candidate];
    if (Array.isArray(list)) {
      rules.push(...list);
    }
    if (features.autoSyncQuickFixes !== false && quickFixes?.proceduralDomains?.[candidate]) {
      rules.push(...quickFixes.proceduralDomains[candidate]);
    }
    for (const sel of settings.customCosmeticRules?.[candidate] ?? []) {
      const parsed = parseProceduralSelector(sel);
      if (!parsed) continue;
      if (parsed.ops.length === 1 && parsed.ops[0].type === 'style') continue;
      rules.push(parsed);
    }
  }

  return { active: true, rules };
}
