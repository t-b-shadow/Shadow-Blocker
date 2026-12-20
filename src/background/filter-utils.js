import { normalizeDomain } from './storage.js';

export const ALL_RESOURCE_TYPES = [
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

export const SUBRESOURCE_TYPES = ALL_RESOURCE_TYPES.filter((t) => t !== 'main_frame');

/**
 * Strips browser-unsupported resourceTypes (e.g. Chromium-only `webtransport` / `webbundle`
 * in Firefox MV3) from DNR rule arrays while keeping matching rules intact.
 */
export function sanitizeDnrRulesForPlatform(rules, unsupportedTypes = []) {
  if (!Array.isArray(rules)) return [];
  const skip = new Set(unsupportedTypes || []);
  if (skip.size === 0) return rules;

  const out = [];
  for (const rule of rules) {
    const cond = rule?.condition;
    if (!cond || (!Array.isArray(cond.resourceTypes) && !Array.isArray(cond.excludedResourceTypes))) {
      out.push(rule);
      continue;
    }

    const nextCond = { ...cond };
    if (Array.isArray(cond.resourceTypes)) {
      const filtered = cond.resourceTypes.filter((t) => !skip.has(t));
      if (filtered.length === 0) continue;
      nextCond.resourceTypes = filtered;
    }
    if (Array.isArray(cond.excludedResourceTypes)) {
      const filteredEx = cond.excludedResourceTypes.filter((t) => !skip.has(t));
      if (filteredEx.length > 0) {
        nextCond.excludedResourceTypes = filteredEx;
      } else {
        delete nextCond.excludedResourceTypes;
      }
    }
    out.push({ ...rule, condition: nextCond });
  }
  return out;
}

export const DNR_TYPE_MAP = {
  script: 'script',
  image: 'image',
  stylesheet: 'stylesheet',
  css: 'stylesheet',
  xmlhttprequest: 'xmlhttprequest',
  xhr: 'xmlhttprequest',
  subdocument: 'sub_frame',
  sub_frame: 'sub_frame',
  font: 'font',
  media: 'media',
  websocket: 'websocket',
  ping: 'ping',
  object: 'object',
  other: 'other',
  popup: 'main_frame',
};

/**
 * Parses Adblock Plus comma-separated rule modifiers (after `$`) into a
 * Chrome MV3 DNR condition and optional action override (`$csp`, `$removeparam`,
 * or `$document`). Returns null when unsupported modifiers are present.
 */
export function parseFilterModifiers(
  modifierText,
  {
    isAllow = false,
    allowUnsafe = false,
    defaultResourceTypes = SUBRESOURCE_TYPES,
  } = {},
) {
  const condition = {};
  const parts = modifierText.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;

  const resourceTypes = [];
  const removeParams = [];
  let cspValue = null;
  let isDocumentAllow = false;
  let isBadfilter = false;

  for (const part of parts) {
    const lower = part.toLowerCase();

    if (lower === 'badfilter') {
      isBadfilter = true;
    } else if (lower === 'third-party' || lower === '3p') {
      condition.domainType = 'thirdParty';
    } else if (lower === '~third-party' || lower === '1p' || lower === 'first-party') {
      condition.domainType = 'firstParty';
    } else if (lower === 'document' && isAllow) {
      isDocumentAllow = true;
    } else if (lower.startsWith('domain=')) {
      const doms = lower.slice(7).split('|').filter(Boolean);
      const inc = [];
      const exc = [];
      for (const d of doms) {
        if (d.startsWith('~')) {
          const clean = normalizeDomain(d.slice(1));
          if (clean) exc.push(clean);
        } else {
          const clean = normalizeDomain(d);
          if (clean) inc.push(clean);
        }
      }
      if (inc.length === 0 && exc.length === 0) return null;
      if (inc.length > 0) condition.initiatorDomains = inc;
      if (exc.length > 0) condition.excludedInitiatorDomains = exc;
    } else if (lower.startsWith('removeparam=')) {
      if (!allowUnsafe || isAllow) return null;
      const rawParam = part.slice(12).trim();
      const paramCandidates = rawParam.split('|').map((s) => s.trim()).filter(Boolean);
      if (paramCandidates.length === 0) return null;
      for (const p of paramCandidates) {
        if (!/^[a-zA-Z0-9._-]+$/.test(p)) return null;
        removeParams.push(p);
      }
    } else if (lower.startsWith('csp=')) {
      if (!allowUnsafe || isAllow) return null;
      const rawCsp = part.slice(4).trim();
      if (!rawCsp || /[\r\n]/.test(rawCsp)) return null;
      cspValue = rawCsp;
    } else if (DNR_TYPE_MAP[lower]) {
      resourceTypes.push(DNR_TYPE_MAP[lower]);
    } else if (lower === 'match-case') {
      condition.isUrlFilterCaseSensitive = true;
    } else if (lower === 'important' || lower === 'all') {
      // Accepted priority/wildcard markers
    } else {
      return null;
    }
  }

  if (cspValue && removeParams.length > 0) return null;

  if (isBadfilter) {
    if (resourceTypes.length > 0) {
      condition.resourceTypes = [...new Set(resourceTypes)];
    }
    return {
      condition,
      action: { type: isAllow ? 'allow' : 'block' },
      isBadfilter: true,
    };
  }

  if (isDocumentAllow) {
    condition.resourceTypes = ['main_frame', 'sub_frame'];
    return {
      condition,
      action: { type: 'allowAllRequests' },
    };
  }

  if (cspValue) {
    condition.resourceTypes = resourceTypes.length > 0
      ? [...new Set(resourceTypes)]
      : ['main_frame', 'sub_frame'];
    return {
      condition,
      action: {
        type: 'modifyHeaders',
        responseHeaders: [
          {
            header: 'content-security-policy',
            operation: 'append',
            value: cspValue,
          },
        ],
      },
    };
  }

  if (removeParams.length > 0) {
    condition.resourceTypes = resourceTypes.length > 0
      ? [...new Set(resourceTypes)]
      : ['main_frame', 'sub_frame', 'xmlhttprequest'];
    return {
      condition,
      action: {
        type: 'redirect',
        redirect: {
          transform: {
            queryTransform: {
              removeParams: [...new Set(removeParams)],
            },
          },
        },
      },
    };
  }

  condition.resourceTypes = resourceTypes.length > 0
    ? [...new Set(resourceTypes)]
    : defaultResourceTypes;

  return {
    condition,
    action: { type: isAllow ? 'allow' : 'block' },
  };
}
