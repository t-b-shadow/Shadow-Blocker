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
  sanitizeDnrRulesForPlatform,
} from './filter-utils.js';
import { getCapabilities, getExt } from '../platform/index.js';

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

const UNSUPPORTED_RE2_RE = /(?:\(\?[=!<]|\(\?<|\\\d)/;

function isRuleSuppressedByBadfilter(rule, badfilters) {
  if (!rule || badfilters.length === 0) return false;
  const cond = rule.condition || {};

  return badfilters.some((bf) => {
    const bfCond = bf.condition || {};
    let targetMatch = false;

    if (bfCond.requestDomains && cond.requestDomains) {
      targetMatch = bfCond.requestDomains.some((d) => cond.requestDomains.includes(d));
    } else if (bfCond.urlFilter && cond.urlFilter) {
      targetMatch = bfCond.urlFilter === cond.urlFilter;
    } else if (bfCond.regexFilter && cond.regexFilter) {
      targetMatch = bfCond.regexFilter === cond.regexFilter;
    }
    if (!targetMatch) return false;

    if (bfCond.domainType && cond.domainType && bfCond.domainType !== cond.domainType) {
      return false;
    }
    if (bfCond.resourceTypes && cond.resourceTypes) {
      const overlap = bfCond.resourceTypes.some((t) => cond.resourceTypes.includes(t));
      if (!overlap) return false;
    }
    return true;
  });
}

/**
 * Parses a single user-entered network rule line into a Chrome DNR rule
 * condition+action payload (without ID). Supports plain domains ("ads.foo.com"),
 * ABP domain rules ("||ads.foo.com^"), allow rules ("@@||ok.foo.com^"),
 * URL filter patterns ("*://foo.com/ads/*"), RE2 /regex/ rules, and full ABP
 * modifiers ("$script,3p,domain=...,removeparam=...,csp=...,document,badfilter").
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
  if (dollarIdx > 0 && !body.endsWith('/')) {
    modText = body.slice(dollarIdx + 1).trim();
    body = body.slice(0, dollarIdx).trim();
    if (!body || !modText) return null;
  }

  const priority = isAllow ? RULE_PRIORITY.ALLOWLIST : RULE_PRIORITY.USER_BLOCK;

  // Regex filter: /pattern/ or /pattern/$modifiers
  if (body.startsWith('/') && body.endsWith('/') && body.length > 2) {
    const regex = body.slice(1, -1);
    if (!regex || regex.length > 350 || UNSUPPORTED_RE2_RE.test(regex)) {
      return null;
    }
    try {
      new RegExp(regex);
    } catch {
      return null;
    }

    const parsedMod = modText
      ? parseFilterModifiers(modText, { isAllow, allowUnsafe: true, defaultResourceTypes: SUBRESOURCE_TYPES })
      : { condition: { resourceTypes: SUBRESOURCE_TYPES }, action: { type: isAllow ? 'allow' : 'block' } };
    if (!parsedMod) return null;

    const rule = {
      priority,
      action: parsedMod.action,
      condition: {
        ...parsedMod.condition,
        regexFilter: regex,
      },
    };
    if (parsedMod.isBadfilter) rule.isBadfilter = true;
    return rule;
  }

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
      const rule = {
        priority,
        action: parsedMod.action,
        condition: {
          ...parsedMod.condition,
          requestDomains: [domain],
        },
      };
      if (parsedMod.isBadfilter) rule.isBadfilter = true;
      return rule;
    }
  }

  if (!/^[\x20-\x7e]+$/.test(body)) {
    return null;
  }

  const parsedMod = modText
    ? parseFilterModifiers(modText, { isAllow, allowUnsafe: true, defaultResourceTypes: SUBRESOURCE_TYPES })
    : { condition: { resourceTypes: SUBRESOURCE_TYPES }, action: { type: isAllow ? 'allow' : 'block' } };
  if (!parsedMod) return null;

  const rule = {
    priority,
    action: parsedMod.action,
    condition: {
      ...parsedMod.condition,
      urlFilter: body,
    },
  };
  if (parsedMod.isBadfilter) rule.isBadfilter = true;
  return rule;
}

/**
 * Trims compiled dynamic DNR rules safely within browser quotas (30,000 on Chrome,
 * 5,000 on Firefox MV3), preserving highest-priority allowlists, policies, and custom rules first.
 */
export function capDynamicRules(rules, maxRules, maxRegexRules = 1000) {
  if (!Array.isArray(rules)) return [];
  const hasLimit = typeof maxRules === 'number' && maxRules > 0;
  let regexCount = 0;
  for (const r of rules) {
    if (r?.condition?.regexFilter) regexCount += 1;
  }
  if ((!hasLimit || rules.length <= maxRules) && regexCount <= maxRegexRules) {
    return rules;
  }

  const prioritized = rules
    .map((rule, index) => ({ rule, index }))
    .sort((a, b) => {
      const pDiff = (b.rule?.priority ?? 0) - (a.rule?.priority ?? 0);
      return pDiff !== 0 ? pDiff : a.index - b.index;
    });

  const kept = [];
  let keptRegex = 0;
  for (const { rule } of prioritized) {
    if (hasLimit && kept.length >= maxRules) break;
    if (rule?.condition?.regexFilter) {
      if (keptRegex >= maxRegexRules) continue;
      keptRegex += 1;
    }
    kept.push(rule);
  }
  return kept;
}

/**
 * Builds the dynamic DNR rule array from tracking strippers, ETag/header hardening,
 * allowlist, site policies, 3p host matrix, custom user rules ($badfilter//regex/),
 * quick-fixes, and enabled runtime filter subscriptions.
 */
export function buildDynamicRules(settings, subscriptions = [], quickFixes = null, options = {}) {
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

  if (settings.features?.stripEtagHeaders === true) {
    const cond = {
      urlFilter: '|http*',
      domainType: 'thirdParty',
      resourceTypes: SUBRESOURCE_TYPES,
    };
    if (settings.allowlistedDomains.length > 0) {
      cond.excludedInitiatorDomains = settings.allowlistedDomains.slice(0, 4000);
    }
    rules.push({
      id: DYNAMIC_ID_BASE.HEADER_ETAG,
      priority: RULE_PRIORITY.HEADER_HARDENING,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [{ header: 'if-none-match', operation: 'remove' }],
        responseHeaders: [{ header: 'etag', operation: 'remove' }],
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
  const maxPolicyRules = 490;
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

  // uBO-style 3rd-party host matrix (siteHost -> 3p host block/allow)
  let matrixOffset = 0;
  const maxMatrixRules = 490;
  for (const [rawSite, rawTargets] of Object.entries(settings.hostMatrix ?? {})) {
    const siteHost = normalizeDomain(rawSite);
    if (!siteHost || !rawTargets || allowlist.includes(siteHost)) continue;
    for (const [rawTp, mode] of Object.entries(rawTargets)) {
      if (matrixOffset >= maxMatrixRules) break;
      const tpHost = normalizeDomain(rawTp);
      if (!tpHost || (mode !== 'block' && mode !== 'allow')) continue;
      rules.push({
        id: DYNAMIC_ID_BASE.HOST_MATRIX + matrixOffset,
        priority: mode === 'allow' ? RULE_PRIORITY.HOST_MATRIX_ALLOW : RULE_PRIORITY.HOST_MATRIX_BLOCK,
        action: { type: mode },
        condition: {
          initiatorDomains: [siteHost],
          requestDomains: [tpHost],
          resourceTypes: SUBRESOURCE_TYPES,
        },
      });
      matrixOffset += 1;
    }
    if (matrixOffset >= maxMatrixRules) break;
  }

  const parsedCustom = [];
  const badfilters = [];
  for (const rawRule of settings.customNetworkRules) {
    const parsed = parseCustomNetworkRule(rawRule);
    if (!parsed) continue;
    if (parsed.isBadfilter) {
      badfilters.push(parsed);
    } else {
      parsedCustom.push(parsed);
    }
  }

  const maxCustom = 9000;
  let customOffset = 0;
  for (const parsed of parsedCustom) {
    if (customOffset >= maxCustom) break;
    if (isRuleSuppressedByBadfilter(parsed, badfilters)) continue;
    rules.push({
      id: DYNAMIC_ID_BASE.USER_BLOCK + customOffset,
      ...parsed,
    });
    customOffset += 1;
  }

  if (settings.features?.autoSyncQuickFixes !== false && Array.isArray(quickFixes?.networkRules)) {
    const maxQuick = 500;
    let quickOffset = 0;
    for (const qRule of quickFixes.networkRules) {
      if (quickOffset >= maxQuick) break;
      if (isRuleSuppressedByBadfilter(qRule, badfilters)) continue;
      rules.push({
        id: DYNAMIC_ID_BASE.QUICK_FIXES + quickOffset,
        ...qRule,
      });
      quickOffset += 1;
    }
  }

  const maxSubRules = 9000;
  let subOffset = 0;
  for (const sub of subscriptions) {
    if (!sub?.enabled || !Array.isArray(sub.networkRules)) continue;
    for (const rule of sub.networkRules) {
      if (subOffset >= maxSubRules) break;
      if (isRuleSuppressedByBadfilter(rule, badfilters)) continue;
      rules.push({
        id: DYNAMIC_ID_BASE.SUBSCRIPTION + subOffset,
        ...rule,
      });
      subOffset += 1;
    }
    if (subOffset >= maxSubRules) break;
  }

  let finalRules = rules;
  if (Array.isArray(options?.unsupportedResourceTypes) && options.unsupportedResourceTypes.length > 0) {
    finalRules = sanitizeDnrRulesForPlatform(finalRules, options.unsupportedResourceTypes);
  }
  if (typeof options?.maxDynamicRules === 'number' && options.maxDynamicRules > 0) {
    return capDynamicRules(finalRules, options.maxDynamicRules, options.maxRegexRules ?? 1000);
  }
  return finalRules;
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
  const ext = getExt();
  if (!ext?.declarativeNetRequest?.updateEnabledRulesets) return;

  const activeCategories = new Set();
  if (settings.enabledGlobal) {
    if (settings.enabledRulesets.ads) activeCategories.add('ads');
    if (settings.enabledRulesets.privacy) activeCategories.add('privacy');
    if (settings.enabledRulesets.annoyances) activeCategories.add('annoyances');
    if (settings.enabledRulesets.security) activeCategories.add('security');
    if (settings.enabledRulesets.ads || settings.enabledRulesets.privacy) {
      activeCategories.add('redirects');
    }
  }

  const declaredIds = ext?.runtime?.getManifest?.()?.declarative_net_request?.rule_resources
    ?.map((r) => r.id)
    .filter(Boolean) ?? STATIC_RULESET_IDS;

  const enableRulesetIds = [];
  const disableRulesetIds = [];
  for (const id of declaredIds) {
    const baseCategory = id.split('_')[0];
    if (activeCategories.has(baseCategory)) {
      enableRulesetIds.push(id);
    } else {
      disableRulesetIds.push(id);
    }
  }

  try {
    await ext.declarativeNetRequest.updateEnabledRulesets({
      enableRulesetIds,
      disableRulesetIds,
    });
  } catch (err) {
    // Graceful fallback if static quota is tighter in a multi-extension profile:
    // disable unwanted rulesets first, then enable active rulesets one by one within budget.
    console.warn('Batch updateEnabledRulesets failed, retrying per ruleset:', err?.message ?? err);
    if (disableRulesetIds.length > 0) {
      await ext.declarativeNetRequest.updateEnabledRulesets({ disableRulesetIds }).catch(() => {});
    }
    const priorityOrder = ['redirects', 'ads', 'privacy', 'annoyances', 'security'];
    const orderedEnable = [...enableRulesetIds].sort((a, b) => {
      const ia = priorityOrder.indexOf(a.split('_')[0]);
      const ib = priorityOrder.indexOf(b.split('_')[0]);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    for (const id of orderedEnable) {
      try {
        await ext.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: [id] });
      } catch (singleErr) {
        console.warn(`Skipped static ruleset "${id}" due to browser quota:`, singleErr?.message ?? singleErr);
      }
    }
  }
}

export async function syncDynamicRules(settings, subscriptions = [], quickFixes = null) {
  const ext = getExt();
  if (!ext?.declarativeNetRequest?.updateDynamicRules) return 0;

  const caps = getCapabilities(ext);
  const maxDynamicRules =
    ext.declarativeNetRequest.MAX_NUMBER_OF_DYNAMIC_RULES ?? caps.maxDynamicRulesDefault ?? 30000;
  const maxRegexRules = ext.declarativeNetRequest.MAX_NUMBER_OF_REGEX_RULES ?? 1000;

  const existing = await ext.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((rule) => rule.id);
  const addRules = buildDynamicRules(settings, subscriptions, quickFixes, {
    maxDynamicRules,
    maxRegexRules,
    unsupportedResourceTypes: caps.unsupportedDnrResourceTypes,
  });

  await ext.declarativeNetRequest.updateDynamicRules({
    removeRuleIds,
    addRules,
  });
  return addRules.length;
}

export async function syncCosmeticContentScripts(settings, sessionAllowlisted = []) {
  const ext = getExt();
  if (!ext?.scripting?.registerContentScripts) return;

  const registered = await ext.scripting.getRegisteredContentScripts({
    ids: COSMETIC_SCRIPT_IDS,
  });
  if (registered.length > 0) {
    await ext.scripting.unregisterContentScripts({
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
    try {
      await ext.scripting.registerContentScripts(toRegister);
    } catch (err) {
      // Fallback for browsers rejecting persistAcrossSessions
      const stripped = toRegister.map(({ persistAcrossSessions, ...rest }) => rest);
      try {
        await ext.scripting.registerContentScripts(stripped);
      } catch {
        throw err;
      }
    }
  }
}

export async function syncAllRulesWithChrome(settings, subscriptions = [], sessionAllowlisted = [], quickFixes = null) {
  await Promise.allSettled([
    syncEnabledStaticRulesets(settings),
    syncDynamicRules(settings, subscriptions, quickFixes),
    syncCosmeticContentScripts(settings, sessionAllowlisted),
  ]);
}
