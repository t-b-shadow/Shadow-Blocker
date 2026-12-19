import {
  DEFAULT_FEATURES,
  getDomainHierarchy,
  getSitePolicy,
  isDomainInList,
  normalizeDomain,
} from './storage.js';

/**
 * Resolves active cosmetic CSS selectors and feature flags for a hostname
 * given the compiled domain index, active subscriptions, and current settings.
 */
export function resolveCosmeticSelectorsForHost(
  hostname,
  cosmeticIndex,
  settings,
  subscriptions = [],
) {
  const features = settings.features ?? DEFAULT_FEATURES;
  const host = normalizeDomain(hostname);
  if (!host || !settings.enabledGlobal || isDomainInList(host, settings.allowlistedDomains)) {
    return {
      active: false,
      selectors: [],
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
    };
  }

  const sitePolicy = getSitePolicy(host, settings.sitePolicies);
  const cosmeticAllowed = !sitePolicy.noCosmetic;
  const hierarchy = getDomainHierarchy(host);
  const exceptions = new Set();
  const selectors = new Set();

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

    for (const ex of exceptions) {
      selectors.delete(ex);
    }

    for (const candidate of hierarchy) {
      for (const sel of settings.customCosmeticRules[candidate] ?? []) {
        selectors.add(sel);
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
    selectors: [...selectors],
  };
}

/**
 * Resolves compiled procedural cosmetic rules (`:has-text`, `:upward`, `:remove`)
 * for a given hostname.
 */
export function resolveProceduralRulesForHost(hostname, proceduralIndex, settings) {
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
  }

  return { active: true, rules };
}
