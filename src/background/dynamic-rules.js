import {
  DYNAMIC_ID_BASE,
  RULE_PRIORITY,
  STATIC_RULESET_IDS,
  normalizeDomain,
} from './storage.js';
import {
  ALL_RESOURCE_TYPES,
  SUBRESOURCE_TYPES,
  parseFilterModifiers,
} from './filter-utils.js';

const COSMETIC_SCRIPT_IDS = [
  'shadow-cosmetic-ads',
  'shadow-cosmetic-annoyances',
  'shadow-scriptlets',
];

export const TRACKING_QUERY_PARAMS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'igshid',
  'yclid',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
];

/**
 * Parses a single user-entered network rule line into a Chrome DNR rule
 * condition+action payload (without ID). Supports plain domains ("ads.foo.com"),
 * ABP domain rules ("||ads.foo.com^"), allow rules ("@@||ok.foo.com^"),
 * URL filter patterns ("*://foo.com/ads/*"), and full ABP modifiers
 * ("$script,third-party,domain=...,removeparam=...,csp=...,document").
 */
export function parseCustomNetworkRule(rawLine) {
  if (typeof rawLine !== 'string') return null;
  const line = rawLine.trim();
  if (!line || line.startsWith('!') || line.startsWith('#')) return null;

  const isAllow = line.startsWith('@@');
  let body = isAllow ? line.slice(2).trim() : line;
  if (!body) return null;

  let modText = '';
  const dollarIdx = body.lastIndexOf('$');
  if (dollarIdx > 0) {
    modText = body.slice(dollarIdx + 1).trim();
    body = body.slice(0, dollarIdx).trim();
    if (!body || !modText) return null;
  }

  const priority = isAllow ? RULE_PRIORITY.ALLOWLIST : RULE_PRIORITY.USER_BLOCK;

  const domainCandidate = body.startsWith('||') && body.endsWith('^') && !body.includes('/')
    ? body.slice(2, -1)
    : (!body.includes('/') && !body.includes('*') && !body.includes('^') ? body : null);

  if (domainCandidate) {
    const domain = normalizeDomain(domainCandidate);
    if (domain) {
      const parsedMod = modText
        ? parseFilterModifiers(modText, { isAllow, allowUnsafe: true, defaultResourceTypes: ALL_RESOURCE_TYPES })
        : { condition: { resourceTypes: ALL_RESOURCE_TYPES }, action: { type: isAllow ? 'allow' : 'block' } };
      if (!parsedMod) return null;
      return {
        priority,
        action: parsedMod.action,
        condition: {
          ...parsedMod.condition,
          requestDomains: [domain],
        },
      };
    }
  }

  if (!/^[\x20-\x7e]+$/.test(body)) {
    return null;
  }

  const parsedMod = modText
    ? parseFilterModifiers(modText, { isAllow, allowUnsafe: true, defaultResourceTypes: SUBRESOURCE_TYPES })
    : { condition: { resourceTypes: SUBRESOURCE_TYPES }, action: { type: isAllow ? 'allow' : 'block' } };
  if (!parsedMod) return null;

  return {
    priority,
    action: parsedMod.action,
    condition: {
      ...parsedMod.condition,
      urlFilter: body,
    },
  };
}

/**
 * Builds the dynamic DNR rule array from tracking stripper, allowlist,
 * custom user rules, and enabled runtime filter subscriptions.
 */
export function buildDynamicRules(settings, subscriptions = []) {
  if (!settings.enabledGlobal) {
    return [];
  }

  const rules = [];

  if (settings.features?.stripTrackingParams !== false) {
    const condition = {
      urlFilter: '|http*',
      resourceTypes: ['main_frame'],
    };
    if (settings.allowlistedDomains.length > 0) {
      condition.excludedRequestDomains = settings.allowlistedDomains.slice(0, 4000);
    }
    rules.push({
      id: DYNAMIC_ID_BASE.TRACKING_STRIPPER,
      priority: RULE_PRIORITY.TRACKING_PARAM,
      action: {
        type: 'redirect',
        redirect: {
          transform: {
            queryTransform: {
              removeParams: TRACKING_QUERY_PARAMS,
            },
          },
        },
      },
      condition,
    });
  }

  if (settings.features?.stripTrackingHeaders !== false) {
    const cond = {
      urlFilter: '|http*',
      resourceTypes: ALL_RESOURCE_TYPES,
    };
    if (settings.allowlistedDomains.length > 0) {
      cond.excludedInitiatorDomains = settings.allowlistedDomains.slice(0, 4000);
    }
    rules.push({
      id: DYNAMIC_ID_BASE.HEADER_TRACKING,
      priority: RULE_PRIORITY.HEADER_HARDENING,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          { header: 'x-client-data', operation: 'remove' },
          { header: 'attribution-reporting-eligible', operation: 'remove' },
        ],
        responseHeaders: [
          { header: 'attribution-reporting-register-source', operation: 'remove' },
          { header: 'attribution-reporting-register-trigger', operation: 'remove' },
        ],
      },
      condition: cond,
    });
  }

  if (settings.features?.stripThirdPartyReferer === true) {
    const cond = {
      urlFilter: '|http*',
      domainType: 'thirdParty',
      resourceTypes: SUBRESOURCE_TYPES,
    };
    if (settings.allowlistedDomains.length > 0) {
      cond.excludedInitiatorDomains = settings.allowlistedDomains.slice(0, 4000);
    }
    rules.push({
      id: DYNAMIC_ID_BASE.HEADER_REFERER,
      priority: RULE_PRIORITY.HEADER_HARDENING,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [{ header: 'referer', operation: 'remove' }],
      },
      condition: cond,
    });
  }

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

  // Per-site granular mode overrides (3p scripts, 3p frames, remote fonts)
  let policyOffset = 0;
  const maxPolicyRules = 990;
  for (const [rawHost, policy] of Object.entries(settings.sitePolicies ?? {})) {
    const host = normalizeDomain(rawHost);
    if (!host || !policy) continue;

    if (policy.block3pScripts && policyOffset < maxPolicyRules) {
      rules.push({
        id: DYNAMIC_ID_BASE.SITE_POLICY + policyOffset,
        priority: RULE_PRIORITY.SITE_POLICY,
        action: { type: 'block' },
        condition: {
          initiatorDomains: [host],
          domainType: 'thirdParty',
          resourceTypes: ['script'],
        },
      });
      policyOffset += 1;
    }

    if (policy.block3pFrames && policyOffset < maxPolicyRules) {
      rules.push({
        id: DYNAMIC_ID_BASE.SITE_POLICY + policyOffset,
        priority: RULE_PRIORITY.SITE_POLICY,
        action: { type: 'block' },
        condition: {
          initiatorDomains: [host],
          domainType: 'thirdParty',
          resourceTypes: ['sub_frame'],
        },
      });
      policyOffset += 1;
    }

    if (policy.blockRemoteFonts && policyOffset < maxPolicyRules) {
      rules.push({
        id: DYNAMIC_ID_BASE.SITE_POLICY + policyOffset,
        priority: RULE_PRIORITY.SITE_POLICY,
        action: { type: 'block' },
        condition: {
          initiatorDomains: [host],
          resourceTypes: ['font'],
        },
      });
      policyOffset += 1;
    }
  }

  const maxCustom = 9000;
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

  const maxSubRules = 9000;
  let subOffset = 0;
  for (const sub of subscriptions) {
    if (!sub?.enabled || !Array.isArray(sub.networkRules)) continue;
    for (const rule of sub.networkRules) {
      if (subOffset >= maxSubRules) break;
      rules.push({
        id: DYNAMIC_ID_BASE.SUBSCRIPTION + subOffset,
        ...rule,
      });
      subOffset += 1;
    }
    if (subOffset >= maxSubRules) break;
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
    if (settings.enabledRulesets.security) enableRulesetIds.push('security');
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

export async function syncDynamicRules(settings, subscriptions = []) {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((rule) => rule.id);
  const addRules = buildDynamicRules(settings, subscriptions);

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds,
    addRules,
  });
  return addRules.length;
}

export async function syncCosmeticContentScripts(settings, sessionAllowlisted = []) {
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

  const allAllowlisted = [
    ...settings.allowlistedDomains,
    ...(Array.isArray(sessionAllowlisted) ? sessionAllowlisted : []),
  ];
  const noCosmeticHosts = Object.entries(settings.sitePolicies ?? {})
    .filter(([, pol]) => pol?.noCosmetic === true)
    .map(([host]) => host);
  const excludeMatches = buildExcludeMatchPatterns(allAllowlisted);
  const cosmeticExcludeMatches = buildExcludeMatchPatterns([
    ...allAllowlisted,
    ...noCosmeticHosts,
  ]);
  const toRegister = [];

  if (settings.enabledRulesets.ads) {
    const adsExcludeMatches = [
      ...new Set([
        ...cosmeticExcludeMatches,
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

    if (settings.features?.scriptletsEnabled !== false) {
      toRegister.push({
        id: 'shadow-scriptlets',
        matches: ['<all_urls>'],
        excludeMatches: [
          ...new Set([
            ...excludeMatches,
            '*://*.youtube.com/*',
            '*://youtube.com/*',
          ]),
        ],
        js: ['rulesets/scriptlets-bundle.js'],
        world: 'MAIN',
        runAt: 'document_start',
        allFrames: true,
        persistAcrossSessions: true,
      });
    }
  }

  if (settings.enabledRulesets.annoyances) {
    toRegister.push({
      id: 'shadow-cosmetic-annoyances',
      matches: ['<all_urls>'],
      ...(cosmeticExcludeMatches.length > 0 ? { excludeMatches: cosmeticExcludeMatches } : {}),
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

export async function syncAllRulesWithChrome(settings, subscriptions = [], sessionAllowlisted = []) {
  await Promise.all([
    syncEnabledStaticRulesets(settings),
    syncDynamicRules(settings, subscriptions),
    syncCosmeticContentScripts(settings, sessionAllowlisted),
  ]);
}
