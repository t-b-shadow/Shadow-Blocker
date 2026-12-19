import { RULE_PRIORITY, normalizeDomain } from './storage.js';

const DNR_TYPE_MAP = {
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
  other: 'other',
};

const SUBRESOURCE_TYPES = [
  'sub_frame',
  'stylesheet',
  'script',
  'image',
  'font',
  'object',
  'xmlhttprequest',
  'ping',
  'media',
  'websocket',
  'other',
];

const UNSAFE_CSS_RE = /(?::-abp-|:has-text\(|:matches-css|:matches-path|:upward\(|:xpath\(|:remove\(|:style\(|[\n\r{}<\\])/i;
const HOSTS_IGNORED_NAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'local',
  'broadcasthost',
  'ip6-localhost',
  'ip6-loopback',
  '0.0.0.0',
]);

function parseModifierPart(modifierText) {
  const condition = {};
  const parts = modifierText.split(',').map((p) => p.trim()).filter(Boolean);
  const resourceTypes = [];
  let hasUnsupported = false;

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === 'third-party' || lower === '3p') {
      condition.domainType = 'thirdParty';
    } else if (lower === '~third-party' || lower === '1p' || lower === 'first-party') {
      condition.domainType = 'firstParty';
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
      if (inc.length > 0) condition.initiatorDomains = inc;
      if (exc.length > 0) condition.excludedInitiatorDomains = exc;
    } else if (DNR_TYPE_MAP[lower]) {
      resourceTypes.push(DNR_TYPE_MAP[lower]);
    } else if (
      ['important', 'all', 'match-case'].includes(lower)
    ) {
      // Safe no-op modifiers for dynamic rules
      if (lower === 'match-case') condition.isUrlFilterCaseSensitive = true;
    } else {
      hasUnsupported = true;
      break;
    }
  }

  if (hasUnsupported) return null;
  condition.resourceTypes = resourceTypes.length > 0 ? [...new Set(resourceTypes)] : SUBRESOURCE_TYPES;
  return condition;
}

/**
 * Compiles raw Adblock-syntax or hosts-file text in the browser into safe
 * Chrome MV3 DNR payloads (without IDs) + cosmetic rules.
 */
export function compileCustomFilterList(rawText, { maxNetworkRules = 4000, maxCosmeticGeneric = 500 } = {}) {
  const networkRules = [];
  const cosmeticGeneric = [];
  const cosmeticDomains = {}; // domain -> { hide: string[], exceptions: string[] }
  const seenNetwork = new Set();
  const seenGenericCss = new Set();
  let skipped = 0;

  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { networkRules, cosmeticGeneric, cosmeticDomains, skipped };
  }

  const ensureDom = (dom) => {
    if (!cosmeticDomains[dom]) cosmeticDomains[dom] = { hide: [], exceptions: [] };
    return cosmeticDomains[dom];
  };

  const lines = rawText.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('!') || line.startsWith('[')) continue;

    // Hosts-file format: 0.0.0.0 ads.example.com or 127.0.0.1 ads.example.com
    const hostsMatch = line.match(/^(?:0\.0\.0\.0|127\.0\.0\.1)\s+([^\s#]+)/);
    if (hostsMatch) {
      const host = normalizeDomain(hostsMatch[1]);
      if (host && !HOSTS_IGNORED_NAMES.has(host) && networkRules.length < maxNetworkRules) {
        const key = `block:${host}`;
        if (!seenNetwork.has(key)) {
          seenNetwork.add(key);
          networkRules.push({
            priority: RULE_PRIORITY.SUBSCRIPTION,
            action: { type: 'block' },
            condition: { requestDomains: [host], resourceTypes: SUBRESOURCE_TYPES },
          });
        }
      }
      continue;
    }

    // Skip unsupported extended cosmetic / scriptlet lines
    if (
      line.includes('##+js(') ||
      line.includes('#?#') ||
      line.includes('#%#') ||
      line.includes('#$#')
    ) {
      skipped += 1;
      continue;
    }

    // Cosmetic rule (## or #@#)
    const excIdx = line.indexOf('#@#');
    const hideIdx = excIdx === -1 ? line.indexOf('##') : -1;
    if (excIdx !== -1 || hideIdx !== -1) {
      const isException = excIdx !== -1;
      const splitAt = isException ? excIdx : hideIdx;
      const domPart = line.slice(0, splitAt).trim();
      const selector = line.slice(splitAt + (isException ? 3 : 2)).trim();

      if (!selector || selector.length > 300 || UNSAFE_CSS_RE.test(selector)) {
        skipped += 1;
        continue;
      }

      if (!domPart) {
        if (!isException && cosmeticGeneric.length < maxCosmeticGeneric && !seenGenericCss.has(selector)) {
          seenGenericCss.add(selector);
          cosmeticGeneric.push(selector);
        }
      } else {
        const doms = domPart.split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
        for (const d of doms) {
          if (d.startsWith('~') || d.includes('*')) continue;
          const clean = normalizeDomain(d);
          if (!clean) continue;
          const entry = ensureDom(clean);
          if (isException) {
            if (!entry.exceptions.includes(selector)) entry.exceptions.push(selector);
          } else if (!entry.hide.includes(selector)) {
            entry.hide.push(selector);
          }
        }
      }
      continue;
    }

    // Network rule
    if (networkRules.length >= maxNetworkRules) continue;
    if (line.startsWith('/') && line.includes('/', 1)) {
      skipped += 1;
      continue; // Skip raw regex rules in runtime subscription compiler
    }

    const isAllow = line.startsWith('@@');
    let body = isAllow ? line.slice(2) : line;
    let modText = '';
    const dollarIdx = body.lastIndexOf('$');
    if (dollarIdx > 0) {
      modText = body.slice(dollarIdx + 1);
      body = body.slice(0, dollarIdx);
    }

    const parsedCondition = modText ? parseModifierPart(modText) : { resourceTypes: SUBRESOURCE_TYPES };
    if (!parsedCondition) {
      skipped += 1;
      continue;
    }

    const cleanBody = body.trim();
    if (!cleanBody || cleanBody.length < 3) continue;

    // Fast domain anchor ||domain.com^
    if (cleanBody.startsWith('||') && cleanBody.endsWith('^') && !cleanBody.slice(2, -1).includes('/')) {
      const host = normalizeDomain(cleanBody.slice(2, -1));
      if (host) {
        const key = `${isAllow ? 'allow' : 'block'}:${host}:${modText}`;
        if (!seenNetwork.has(key)) {
          seenNetwork.add(key);
          networkRules.push({
            priority: isAllow ? RULE_PRIORITY.SUBSCRIPTION + 100 : RULE_PRIORITY.SUBSCRIPTION,
            action: { type: isAllow ? 'allow' : 'block' },
            condition: {
              ...parsedCondition,
              requestDomains: [host],
            },
          });
        }
        continue;
      }
    }

    // Standard URL filter (non-ASCII domains/paths skipped for DNR safety)
    if (!/^[\x20-\x7e]+$/.test(cleanBody)) {
      skipped += 1;
      continue;
    }

    const key = `${isAllow ? 'allow' : 'block'}:url:${cleanBody}:${modText}`;
    if (!seenNetwork.has(key)) {
      seenNetwork.add(key);
      networkRules.push({
        priority: isAllow ? RULE_PRIORITY.SUBSCRIPTION + 100 : RULE_PRIORITY.SUBSCRIPTION,
        action: { type: isAllow ? 'allow' : 'block' },
        condition: {
          ...parsedCondition,
          urlFilter: cleanBody,
        },
      });
    }
  }

  return { networkRules, cosmeticGeneric, cosmeticDomains, skipped };
}
