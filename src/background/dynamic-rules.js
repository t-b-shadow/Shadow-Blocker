import {
  DYNAMIC_ID_BASE,
  RULE_PRIORITY,
  STATIC_RULESET_IDS,
  normalizeDomain,
} from './storage.js';

const COSMETIC_SCRIPT_IDS = [
  'shadow-cosmetic-ads',
  'shadow-cosmetic-annoyances',
];

const ALL_RESOURCE_TYPES = [
  'main_frame',
  'sub_frame',
  'stylesheet',
  'script',
  'image',
  'font',
  'object',
  'xmlhttprequest',
  'ping',
  'csp_report',
  'media',
  'websocket',
  'webtransport',
  'webbundle',
  'other',
];

const SUBRESOURCE_TYPES = ALL_RESOURCE_TYPES.filter((t) => t !== 'main_frame');

/**
 * Parses a single user-entered network rule line into a Chrome DNR rule
 * condition+action payload (without ID). Supports plain domains ("ads.foo.com"),
 * ABP domain rules ("||ads.foo.com^"), or URL filter patterns ("*://foo.com/ads/*").
 */
export function parseCustomNetworkRule(rawLine) {
  if (typeof rawLine !== 'string') return null;
  const line = rawLine.trim();
  if (!line || line.startsWith('!') || line.startsWith('#')) return null;

  const isAllow = line.startsWith('@@');
  const body = isAllow ? line.slice(2).trim() : line;
  if (!body) return null;

  const action = { type: isAllow ? 'allow' : 'block' };
  const priority = isAllow ? RULE_PRIORITY.ALLOWLIST : RULE_PRIORITY.USER_BLOCK;

  // Check if input is a clean domain (either plain "ads.example.com" or "||ads.example.com^")
  const domainCandidate = body.startsWith('||') && body.endsWith('^') && !body.includes('/')
    ? body.slice(2, -1)
    : (!body.includes('/') && !body.includes('*') && !body.includes('^') ? body : null);

  if (domainCandidate) {
    const domain = normalizeDomain(domainCandidate);
    if (domain) {
      return {
        priority,
        action,
        condition: {
          requestDomains: [domain],
          resourceTypes: ALL_RESOURCE_TYPES,
        },
      };
    }
  }

  return {
    priority,
    action,
    condition: {
      urlFilter: body,
      resourceTypes: SUBRESOURCE_TYPES,
    },
  };
}

/**
 * Builds the dynamic DNR rule array from current allowlist and custom rules.
 */
export function buildDynamicRules(settings) {
  if (!settings.enabledGlobal) {
    return [];
  }

  const rules = [];
  const allowlist = settings.allowlistedDomains.slice(0, 4000);

  allowlist.forEach((domain, idx) => {
    rules.push({
      id: DYNAMIC_ID_BASE.ALLOWLIST_MAIN + idx,
      priority: RULE_PRIORITY.ALLOWLIST,
      action: { type: 'allowAllRequests' },
      condition: {
        requestDomains: [domain],
        resourceTypes: ['main_frame', 'sub_frame'],
      },
    });

    rules.push({
      id: DYNAMIC_ID_BASE.ALLOWLIST_INITIATOR + idx,
      priority: RULE_PRIORITY.ALLOWLIST,
      action: { type: 'allow' },
      condition: {
        initiatorDomains: [domain],
        resourceTypes: ALL_RESOURCE_TYPES,
      },
    });
  });

  const maxCustom = 15000;
  let customOffset = 0;
  for (const rawRule of settings.customNetworkRules) {
    if (customOffset >= maxCustom) break;
    const parsed = parseCustomNetworkRule(rawRule);
    if (!parsed) continue;
    rules.push({
      id: DYNAMIC_ID_BASE.USER_BLOCK + customOffset,
      ...parsed,
    });
    customOffset += 1;
  }

  return rules;
}

/**
 * Builds valid Chrome match patterns for excluding allowlisted domains from
 * registered document_start CSS content scripts.
 */
export function buildExcludeMatchPatterns(domains) {
  const patterns = new Set();
  for (const rawDomain of domains) {
    const domain = normalizeDomain(rawDomain);
    if (!domain || domain.includes(':')) continue;
    patterns.add(`*://${domain}/*`);
    if (domain.includes('.')) {
      patterns.add(`*://*.${domain}/*`);
    }
  }
  return [...patterns];
}

export async function syncEnabledStaticRulesets(settings) {
  const enableRulesetIds = [];
  if (settings.enabledGlobal) {
    if (settings.enabledRulesets.ads) enableRulesetIds.push('ads');
    if (settings.enabledRulesets.privacy) enableRulesetIds.push('privacy');
    if (settings.enabledRulesets.annoyances) enableRulesetIds.push('annoyances');
    if (settings.enabledRulesets.ads || settings.enabledRulesets.privacy) {
      enableRulesetIds.push('redirects');
    }
  }

  const disableRulesetIds = STATIC_RULESET_IDS.filter(
    (id) => !enableRulesetIds.includes(id),
  );

  await chrome.declarativeNetRequest.updateEnabledRulesets({
    enableRulesetIds,
    disableRulesetIds,
  });
}

export async function syncDynamicRules(settings) {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((rule) => rule.id);
  const addRules = buildDynamicRules(settings);

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds,
    addRules,
  });
  return addRules.length;
}

export async function syncCosmeticContentScripts(settings) {
  const registered = await chrome.scripting.getRegisteredContentScripts({
    ids: COSMETIC_SCRIPT_IDS,
  });
  if (registered.length > 0) {
    await chrome.scripting.unregisterContentScripts({
      ids: registered.map((item) => item.id),
    });
  }

  if (!settings.enabledGlobal) {
    return;
  }

  const excludeMatches = buildExcludeMatchPatterns(settings.allowlistedDomains);
  const toRegister = [];

  if (settings.enabledRulesets.ads) {
    // Exclude generic bait CSS (e.g. .adsbox) on YouTube so DOM canary checks
    // do not detect cosmetic stylesheets; YouTube uses its own rules instead.
    const adsExcludeMatches = [
      ...new Set([
        ...excludeMatches,
        '*://*.youtube.com/*',
        '*://youtube.com/*',
      ]),
    ];
    toRegister.push({
      id: 'shadow-cosmetic-ads',
      matches: ['<all_urls>'],
      excludeMatches: adsExcludeMatches,
      css: ['rulesets/cosmetic-ads.css'],
      runAt: 'document_start',
      allFrames: true,
      persistAcrossSessions: true,
    });
  }

  if (settings.enabledRulesets.annoyances) {
    toRegister.push({
      id: 'shadow-cosmetic-annoyances',
      matches: ['<all_urls>'],
      ...(excludeMatches.length > 0 ? { excludeMatches } : {}),
      css: ['rulesets/cosmetic-annoyances.css'],
      runAt: 'document_start',
      allFrames: true,
      persistAcrossSessions: true,
    });
  }

  if (toRegister.length > 0) {
    await chrome.scripting.registerContentScripts(toRegister);
  }
}

export async function syncAllRulesWithChrome(settings) {
  await Promise.all([
    syncEnabledStaticRulesets(settings),
    syncDynamicRules(settings),
    syncCosmeticContentScripts(settings),
  ]);
}
