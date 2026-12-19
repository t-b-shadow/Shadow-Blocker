import {
  getDomainHierarchy,
  isDomainInList,
  normalizeDomain,
} from './storage.js';

/**
 * Resolves active cosmetic CSS selectors for a hostname given the compiled
 * domain index and current user settings.
 */
export function resolveCosmeticSelectorsForHost(hostname, cosmeticIndex, settings) {
  const host = normalizeDomain(hostname);
  if (!host || !settings.enabledGlobal) {
    return { active: false, selectors: [], adsEnabled: false, annoyancesEnabled: false };
  }
  if (isDomainInList(host, settings.allowlistedDomains)) {
    return { active: false, selectors: [], adsEnabled: false, annoyancesEnabled: false };
  }

  const hierarchy = getDomainHierarchy(host);
  const exceptions = new Set();
  const selectors = new Set();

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

  for (const ex of exceptions) {
    selectors.delete(ex);
  }

  // User-picked custom cosmetic rules override built-in exceptions for that host
  for (const candidate of hierarchy) {
    for (const sel of settings.customCosmeticRules[candidate] ?? []) {
      selectors.add(sel);
    }
  }

  return {
    active: true,
    adsEnabled: Boolean(settings.enabledRulesets.ads),
    annoyancesEnabled: Boolean(settings.enabledRulesets.annoyances),
    selectors: [...selectors],
  };
}
