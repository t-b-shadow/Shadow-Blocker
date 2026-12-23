import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { Filter, FilterConverter } from '@adguard/dnr-converter';
import { CosmeticRuleParser, CosmeticRuleType, QuoteUtils } from '@adguard/agtree';
import { convertScriptletToAdg } from '@adguard/scriptlets/converters';
import { scriptlets } from '@adguard/scriptlets';
import {
  UNSUPPORTED_COSMETIC_PATTERN,
  parseProceduralSelector,
} from '../src/background/procedural-parser.js';

export { parseProceduralSelector };

export const COMPACT_RULE_BUDGETS = {
  ads: 10500,
  privacy: 15500,
  annoyances: 2900,
  security: 1000,
};

const COMPACT_HIGH_SIGNAL_HOSTS = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'googleapis.com',
  'adservice.google.com',
  'google-analytics.com',
  'googleanalytics.com',
  'googletagmanager.com',
  'fundingchoicesmessages.google.com',
  'facebook.net',
  'facebook.com',
  'taboola.com',
  'outbrain.com',
  'adroll.com',
  'criteo.',
  'quantserve.com',
  'quantcast.com',
  'scorecardresearch.com',
  'siftscience.com',
  'uidapi.com',
  'appsflyer.com',
  'branch.io',
  'dai.google.com',
  'tkqlhce.com',
  'zenaps.com',
  'dynamicyield.com',
  'jwpsrv.com',
  'crashlytics.com',
  'braze.com',
  'coinimp.com',
  'webminepool',
  'minero',
  'coinhive',
  'pinterest.com',
  'linkedin.com',
  'licdn.com',
  'tiktok.com',
  'tiktokv.com',
  'byteoversea.com',
  'ads-twitter.com',
  'twitter.com',
  'x.com',
  'snapchat.com',
  'reddit.com',
  'redditmedia.com',
  'quora.com',
  'tumblr.com',
  'vk.com',
  'mail.ru',
  'spotify.com',
  'tritondigital.com',
  'teads.tv',
  'tremorhub.com',
  'pubmatic.com',
  'openx.net',
  'rubiconproject.com',
  'adnxs.com',
  'casalemedia.com',
  'indexexchange.com',
  'revcontent.com',
  'mgid.com',
  'ntv.io',
  'applovin.com',
  'vungle.com',
  'chartboost.com',
  'unityads.',
  'rayjump.com',
  'inmobi.com',
  'ironsource',
  'supersonicads.com',
  'pangleglobal.com',
  'media.net',
  'amazon-adsystem.com',
  'amazonaws.com',
  'amazon.com',
  'doubleverify.com',
  'adsafeprotected.com',
  'insightexpressai.com',
  'hotjar.com',
  'mxpnl.com',
  'mixpanel.com',
  'amplitude.com',
  'segment.com',
  'segment.io',
  'heapanalytics.com',
  'fullstory.com',
  'crazyegg.com',
  'luckyorange.',
  'mouseflow.com',
  'freshmarketer.com',
  'clarity.ms',
  'cloudflareinsights.com',
  'posthog.com',
  'rudderstack.com',
  'rudderlabs.com',
  'snowplowanalytics.com',
  'fingerprintjs.com',
  'fpjs.io',
  'bnc.lt',
  'datadoghq.com',
  'lr-ingest.com',
  'sentry',
  'sentry-cdn.com',
  'bugsnag.com',
  'rollbar.com',
  'raygun.io',
  'adobe.io',
  'omtrdc.net',
  'adobe.com',
  'bluekai.com',
  'oracleinfinity.io',
  'crwdcntrl.net',
  'id5-sync.com',
  'rlcdn.com',
  'adsrvr.org',
  'imrworldwide.com',
  'tapad.com',
  'zemanta.com',
  'sharethrough.com',
  '3lift.com',
  'spotxchange.com',
  'freewheel.tv',
  'connatix.com',
  'vidyard.com',
  'adswizz.com',
  'megaphone.fm',
  'iheart.com',
  'soundcloud.com',
  'deezer.com',
  'yandex.ru',
  'yahoo.com',
  'yahooinc.com',
  'bing.com',
  'microsoft.com',
  'msn.com',
  'apple.com',
  'icloud.com',
  'mzstatic.com',
  'hicloud.com',
  'huawei.com',
  'xiaomi.com',
  'miui.com',
  'samsung.com',
  'samsunghealthcn.com',
  'oppomobile.com',
  'oneplus.net',
  'realme.com',
  'realmemobile.com',
  'lge.com',
  'smartclip.',
  'roku.com',
  'vizio.com',
  'cookielaw.org',
  'onetrust.com',
  'cookiebot.com',
  'usercentrics.eu',
  'trustarc.com',
  'privacy-mgmt.com',
  'osano.com',
  'skimresources.com',
  'redirectingat.com',
  'impactradius-event.com',
  'pepperjamnetwork.com',
  'partnerstack.com',
  'prf.hn',
  'awin1.com',
  'viglink.com',
  'intercom',
  'hubspot',
  'hs-',
  'klaviyo',
  'marketo',
  'pardot',
  'zendesk',
  'zdassets',
  'crisp.chat',
  'driftt.com',
  'yesware.com',
  'sendgrid',
  'mandrillapp',
  'mailgun',
  'mailchimp',
  'customer.io',
  'onesignal.com',
  'optimizely',
  'visualwebsiteoptimizer',
  'launchdarkly',
  'split.io',
  'abtasty',
  'kameleoon',
  'convertexperiments',
  'smoot.apple',
  'ad.gt',
];

function extractRuleHosts(rule) {
  const c = rule?.condition || {};
  const hosts = [];
  if (Array.isArray(c.requestDomains)) {
    for (const d of c.requestDomains) hosts.push(String(d).toLowerCase());
  }
  const uf = c.urlFilter || '';
  if (uf.startsWith('||')) {
    const rest = uf.slice(2).replace(/\^/g, '');
    const slash = rest.indexOf('/');
    const h = (slash > 0 ? rest.slice(0, slash) : rest).toLowerCase();
    if (h && !h.includes('*') && !h.includes('?')) hosts.push(h);
  }
  return hosts;
}

export function buildDomainConsensusMap(sourceTexts) {
  const domainSources = new Map();
  for (let idx = 0; idx < sourceTexts.length; idx += 1) {
    const srcTag = `src_${idx}`;
    const lines = String(sourceTexts[idx] || '').split(/\r?\n/);
    for (const raw of lines) {
      const l = raw.trim();
      if (!l || l.startsWith('!') || l.startsWith('@@') || l.includes('#')) continue;
      const m = /^\|\|([a-z0-9.-]+)\^(?:\$([^$]+))?$/.exec(l);
      if (!m) continue;
      const mod = m[2] || '';
      if (mod.includes('domain=') || mod.includes('badfilter')) continue;
      const host = m[1].toLowerCase();
      let set = domainSources.get(host);
      if (!set) {
        set = new Set();
        domainSources.set(host, set);
      }
      set.add(srcTag);
    }
  }
  const counts = new Map();
  for (const [host, set] of domainSources.entries()) {
    counts.set(host, set.size);
  }
  return counts;
}

function lookupConsensusCount(hosts, consensusMap) {
  if (!consensusMap || !hosts.length) return 0;
  let best = 0;
  for (const host of hosts) {
    const parts = host.split('.');
    for (let i = 0; i < parts.length - 1; i += 1) {
      const c = consensusMap.get(parts.slice(i).join('.')) || 0;
      if (c > best) best = c;
    }
  }
  return best;
}

export function scoreRuleForCompactBudget(rule, consensusMap = null) {
  const act = rule?.action?.type;
  if (act === 'redirect' || act === 'modifyHeaders') return 12000;
  if (act === 'allow' || act === 'allowAllRequests') {
    return rule?.condition?.initiatorDomains ? 1500 : 9500;
  }

  const c = rule?.condition || {};
  let s = 0;
  if (!c.initiatorDomains && (rule?.priority ?? 1) >= 100) s += 5000;
  if (!c.initiatorDomains) s += 2000;
  if (!c.requestMethods) s += 150;

  const rt = c.resourceTypes;
  if (!rt) s += 900;
  else if (rt.includes('xmlhttprequest') && rt.includes('script')) s += 700;
  else if (rt.includes('xmlhttprequest') || rt.includes('script')) s += 450;

  const hosts = extractRuleHosts(rule);
  const consensus = lookupConsensusCount(hosts, consensusMap);
  if (!c.initiatorDomains && consensus > 0) {
    s += Math.min(consensus, 6) * 800;
  }

  const uf = c.urlFilter || '';
  if (!c.initiatorDomains && !uf.startsWith('||') && uf.length > 0 && uf.length <= 28 && !uf.includes('?')) {
    s += 1150 + Math.max(0, 28 - uf.length) * 4;
  } else if (/^\|\|[^/*^?]+\^?$/.test(uf)) {
    const host = uf.slice(2).replace(/\^$/, '').toLowerCase();
    const parts = host.split('.');
    s += 1000;
    if (COMPACT_HIGH_SIGNAL_HOSTS.some((sig) => host.includes(sig))) {
      s += 1500;
    }
    if (parts.length <= 3) s += 10;
    s += Math.max(0, 10 - Math.floor(host.length / 5));
  } else if (Array.isArray(c.requestDomains) && !uf) {
    s += 1000;
    if (hosts.some((h) => COMPACT_HIGH_SIGNAL_HOSTS.some((sig) => h.includes(sig)))) {
      s += 1500;
    }
  } else if (uf.startsWith('||') && !uf.includes('?')) {
    s += 600 + Math.max(0, 20 - Math.floor(uf.length / 3));
    if (COMPACT_HIGH_SIGNAL_HOSTS.some((sig) => uf.includes(sig))) {
      s += 1200;
    }
  }
  return s;
}

/**
 * Trims a compiled DNR rule array under a strict ceiling (`--compact` / Firefox 30k budget),
 * prioritizing broad allow/redirect/modifyHeaders rules, multi-list consensus domains, and high-signal vendors.
 */
export function trimRulesForCompactBudget(rules, maxRules, priorityRules = [], consensusMap = null) {
  if (!Array.isArray(rules) || (rules.length <= maxRules && (!Array.isArray(priorityRules) || priorityRules.length === 0))) {
    return rules;
  }
  const globalAllows = [];
  const siteAllows = [];
  const candidates = [];
  for (const r of rules) {
    if (r?.action?.type === 'allow' || r?.action?.type === 'allowAllRequests') {
      const c = r?.condition || {};
      const isNarrow = Boolean(
        c.initiatorDomains ||
        c.excludedInitiatorDomains ||
        c.domainType === 'firstParty' ||
        (c.urlFilter && c.urlFilter.slice(2).includes('/')),
      );
      if (isNarrow) siteAllows.push(r);
      else globalAllows.push(r);
    } else {
      candidates.push(r);
    }
  }

  const keyOf = (r) => `${r?.action?.type}|${r?.condition?.urlFilter || ''}|${(r?.condition?.requestDomains || []).join(',')}|${(r?.condition?.initiatorDomains || []).join(',')}|${(r?.condition?.resourceTypes || []).join(',')}|${r?.condition?.domainType || ''}`;
  const seen = new Set();
  const kept = [];

  for (const r of globalAllows) {
    if (kept.length >= maxRules) break;
    const k = keyOf(r);
    if (!seen.has(k)) {
      seen.add(k);
      kept.push(r);
    }
  }

  // Reserve a bounded slice for narrow/site-specific allow exceptions so they don't crowd out core blocks
  const siteAllowCap = Math.min(siteAllows.length, Math.max(40, Math.floor(maxRules * 0.02)));
  siteAllows
    .slice()
    .sort((a, b) => {
      const pd = (b?.priority || 1) - (a?.priority || 1);
      if (pd !== 0) return pd;
      return (b?.condition?.initiatorDomains?.length || 0) - (a?.condition?.initiatorDomains?.length || 0);
    })
    .slice(0, siteAllowCap)
    .forEach((r) => {
      if (kept.length >= maxRules) return;
      const k = keyOf(r);
      if (!seen.has(k)) {
        seen.add(k);
        kept.push(r);
      }
    });

  for (const r of priorityRules || []) {
    if (kept.length >= maxRules) break;
    const k = keyOf(r);
    if (!seen.has(k)) {
      seen.add(k);
      kept.push(r);
    }
  }

  const scored = candidates
    .map((r, index) => ({ r, index, s: scoreRuleForCompactBudget(r, consensusMap) }))
    .sort((a, b) => (b.s !== a.s ? b.s - a.s : a.index - b.index));

  for (const { r } of scored) {
    if (kept.length >= maxRules) break;
    const k = keyOf(r);
    if (!seen.has(k)) {
      seen.add(k);
      kept.push(r);
    }
  }
  return kept;
}

/**
 * Loads raw cached upstream filter lists from `.cache/lists/` to build a cross-list domain
 * consensus map when `pack-dist.mjs` trims full rulesets for Firefox or CWS targets.
 */
export async function loadCachedDomainConsensusMap() {
  try {
    const config = JSON.parse(await fs.readFile(SOURCES_PATH, 'utf8'));
    const texts = [];
    for (const [category, spec] of Object.entries(config.categories || {})) {
      for (const list of spec.lists || []) {
        try {
          texts.push(await fs.readFile(path.join(CACHE_DIR, `${category}-${list.id}.txt`), 'utf8'));
        } catch {
          // Optional uncached list
        }
      }
    }
    return texts.length > 0 ? buildDomainConsensusMap(texts) : null;
  } catch {
    return null;
  }
}

/**
 * Trims security block/allow rules before pairing each kept `block` rule with a `main_frame`
 * warning-page redirect so compact budgets keep real malware subresource blocking active.
 */
export function expandAndTrimSecurityRules(rules, maxRules, consensusMap = null) {
  const baseRules = (rules || []).filter(
    (r) => !(r?.action?.type === 'redirect' && r?.action?.redirect?.extensionPath === '/src/blocked/blocked.html'),
  );
  const cappedBase = typeof maxRules === 'number' && maxRules > 0 && baseRules.length * 2 > maxRules
    ? trimRulesForCompactBudget(baseRules, Math.max(1, Math.floor(maxRules / 2)), [], consensusMap)
    : baseRules;
  const expanded = [];
  for (const rule of cappedBase) {
    if (rule.action?.type === 'allow') {
      expanded.push({
        ...rule,
        priority: Math.max(rule.priority ?? 1, 600000),
      });
      continue;
    }
    expanded.push(rule);
    const rTypes = rule.condition?.resourceTypes;
    if (rule.action?.type === 'block' && (!rTypes || rTypes.includes('main_frame'))) {
      expanded.push({
        priority: 500000,
        action: {
          type: 'redirect',
          redirect: { extensionPath: '/src/blocked/blocked.html' },
        },
        condition: {
          ...rule.condition,
          resourceTypes: ['main_frame'],
        },
      });
    }
  }
  return typeof maxRules === 'number' && maxRules > 0 && expanded.length > maxRules
    ? trimRulesForCompactBudget(expanded, maxRules, [], consensusMap)
    : expanded;
}

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const SOURCES_PATH = path.join(ROOT_DIR, 'build', 'sources.json');
const CACHE_DIR = path.join(ROOT_DIR, '.cache', 'lists');
const RULESETS_DIR = path.join(ROOT_DIR, 'rulesets');
const RESOURCES_DIR = path.join(ROOT_DIR, 'resources');
const SCRIPTLET_REDIRECTS_DIR = path.join(
  ROOT_DIR,
  'node_modules',
  '@adguard',
  'scriptlets',
  'dist',
  'redirect-files',
);

const CORE_STUBS = [
  'noopjs.js',
  'noopcss.css',
  'noopjson.json',
  'nooptext.js',
  'noopframe.html',
  '1x1-transparent.gif',
  '2x2-transparent.png',
  'googlesyndication-adsbygoogle.js',
  'googletagservices-gpt.js',
  'google-ima3.js',
  'google-analytics.js',
  'prebid.js',
  'prebid-ads.js',
];

const CUSTOM_LOCAL_STUBS = new Set(['youtube-ad-status.js']);

/**
 * Checks whether a CSS selector extracted from an adblock cosmetic rule is
 * safe and valid to include in a standard browser CSS stylesheet.
 */
export function isStandardCssSelector(selector) {
  if (!selector || selector.length > 400) return false;
  if (UNSUPPORTED_COSMETIC_PATTERN.test(selector)) return false;
  if (/[\n\r{}<\\]/.test(selector)) return false;
  let parens = 0;
  let brackets = 0;
  let quote = null;
  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      parens += 1;
    } else if (ch === ')') {
      parens -= 1;
      if (parens < 0) return false;
    } else if (ch === '[') {
      brackets += 1;
    } else if (ch === ']') {
      brackets -= 1;
      if (brackets < 0) return false;
    }
  }
  return quote === null && parens === 0 && brackets === 0;
}

/**
 * Parses cosmetic element-hiding rules (`##` / `#@#`) from raw filter texts.
 * Separates unconditional generic rules (fast native CSS) from conditional
 * generic rules that have `#@#` domain exclusions.
 */
export function extractCosmeticRules(taggedFilterTexts) {
  const genericAds = new Set();
  const genericAnnoyances = new Set();
  const genericExceptions = new Set();
  const domainRules = {}; // domain -> { ads: string[], annoyances: string[], exceptions: string[] }
  const selectorExclusions = new Map(); // selector -> Set<domain>
  let skipped = 0;

  const ensureDomainEntry = (domain) => {
    if (!domainRules[domain]) {
      domainRules[domain] = { ads: [], annoyances: [], exceptions: [] };
    }
    return domainRules[domain];
  };

  const addSelectorExclusion = (selector, domain) => {
    if (!selectorExclusions.has(selector)) {
      selectorExclusions.set(selector, new Set());
    }
    selectorExclusions.get(selector).add(domain);
  };

  for (const { category, text } of taggedFilterTexts) {
    const lines = text.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('!') || line.startsWith('[')) continue;
      if (!line.includes('##') && !line.includes('#@#')) continue;
      if (line.includes('##+js(') || line.includes('#%#') || line.includes('#$#') || line.includes('#?#')) {
        skipped += 1;
        continue;
      }

      let parsed;
      try {
        parsed = CosmeticRuleParser.parse(line);
      } catch {
        skipped += 1;
        continue;
      }

      if (!parsed || parsed.type !== CosmeticRuleType.ElementHidingRule) {
        skipped += 1;
        continue;
      }

      const selector = parsed.body?.selectorList?.value?.trim();
      if (!isStandardCssSelector(selector)) {
        skipped += 1;
        continue;
      }

      const isException = Boolean(parsed.exception);
      const domains = parsed.domains?.children ?? [];

      if (domains.length === 0) {
        if (isException) {
          genericExceptions.add(selector);
        } else if (category === 'annoyances') {
          genericAnnoyances.add(selector);
        } else {
          genericAds.add(selector);
        }
        continue;
      }

      const positiveDomains = [];
      const excludedDomains = [];
      for (const domNode of domains) {
        const domainVal = domNode.value?.toLowerCase();
        if (!domainVal || domainVal.includes('*')) continue;
        if (domNode.exception) {
          excludedDomains.push(domainVal);
        } else {
          positiveDomains.push(domainVal);
        }
      }

      // Generic rule with domain exclusions like ~example.com##.ad
      if (positiveDomains.length === 0 && excludedDomains.length > 0 && !isException) {
        if (category === 'annoyances') {
          genericAnnoyances.add(selector);
        } else {
          genericAds.add(selector);
        }
        for (const exDom of excludedDomains) {
          ensureDomainEntry(exDom).exceptions.push(selector);
          addSelectorExclusion(selector, exDom);
        }
        continue;
      }

      for (const posDom of positiveDomains) {
        const entry = ensureDomainEntry(posDom);
        if (isException) {
          entry.exceptions.push(selector);
          addSelectorExclusion(selector, posDom);
        } else if (category === 'annoyances') {
          entry.annoyances.push(selector);
        } else {
          entry.ads.push(selector);
        }
      }
      for (const exDom of excludedDomains) {
        ensureDomainEntry(exDom).exceptions.push(selector);
        addSelectorExclusion(selector, exDom);
      }
    }
  }

  for (const ex of genericExceptions) {
    genericAds.delete(ex);
    genericAnnoyances.delete(ex);
  }

  // Move generic selectors that have site-specific `#@#` exclusions out of the
  // unconditional CSS stylesheets so those sites are never broken.
  const conditionalAds = [];
  const conditionalAnnoyances = [];

  for (const [selector, excludedSet] of selectorExclusions.entries()) {
    const excludedDomains = [...excludedSet];
    if (genericAds.has(selector)) {
      genericAds.delete(selector);
      conditionalAds.push({ selector, excludedDomains });
    }
    if (genericAnnoyances.has(selector)) {
      genericAnnoyances.delete(selector);
      conditionalAnnoyances.push({ selector, excludedDomains });
    }
  }

  // Clean up domain entries and remove domain rules cancelled by own exception
  for (const [dom, entry] of Object.entries(domainRules)) {
    const exSet = new Set(entry.exceptions);
    entry.ads = [...new Set(entry.ads)].filter((sel) => !exSet.has(sel));
    entry.annoyances = [...new Set(entry.annoyances)].filter((sel) => !exSet.has(sel));
    entry.exceptions = [...exSet];
    if (entry.ads.length === 0) delete entry.ads;
    if (entry.annoyances.length === 0) delete entry.annoyances;
    if (entry.exceptions.length === 0) delete entry.exceptions;
    if (Object.keys(entry).length === 0) delete domainRules[dom];
  }

  return {
    genericAds: [...genericAds],
    genericAnnoyances: [...genericAnnoyances],
    conditionalGeneric: {
      ads: conditionalAds,
      annoyances: conditionalAnnoyances,
    },
    domainRules,
    stats: {
      genericAds: genericAds.size,
      genericAnnoyances: genericAnnoyances.size,
      conditionalAds: conditionalAds.length,
      conditionalAnnoyances: conditionalAnnoyances.length,
      domains: Object.keys(domainRules).length,
      skipped,
    },
  };
}

const CURATED_SOCIAL_PROCEDURAL = {
  'x.com': [
    {
      baseSelector: 'div[data-testid="cellInnerDiv"]',
      ops: [{ type: 'has', selector: 'span', matcher: { isRegex: true, pattern: '^(?:Ad|Promoted)$', flags: '' } }],
    },
  ],
  'twitter.com': [
    {
      baseSelector: 'div[data-testid="cellInnerDiv"]',
      ops: [{ type: 'has', selector: 'span', matcher: { isRegex: true, pattern: '^(?:Ad|Promoted)$', flags: '' } }],
    },
  ],
  'linkedin.com': [
    {
      baseSelector: 'div.feed-shared-update-v2',
      ops: [{ type: 'has', selector: 'span', matcher: { isRegex: true, pattern: '^Promoted$', flags: '' } }],
    },
    {
      baseSelector: 'li.reusable-search__result-container',
      ops: [{ type: 'has', selector: 'span', matcher: { isRegex: true, pattern: '^Promoted$', flags: '' } }],
    },
  ],
  'reddit.com': [
    {
      baseSelector: 'shreddit-ad-post',
      ops: [{ type: 'remove' }],
    },
  ],
  'facebook.com': [
    {
      baseSelector: 'div[role="article"]',
      ops: [{ type: 'has', selector: 'a[aria-label="Sponsored"]' }],
    },
  ],
  'amazon.com': [
    {
      baseSelector: 'div[data-component-type="s-search-result"]',
      ops: [{ type: 'has', selector: 'span.puis-label-popover-default, span', matcher: { isRegex: true, pattern: '^Sponsored$', flags: '' } }],
    },
  ],
};

/**
 * Extracts domain-scoped procedural cosmetic rules (`#?#`, `:has-text`, `:upward`,
 * `:remove`, `:matches-css`) from upstream filter lists plus curated social rules.
 */
export function extractProceduralRules(taggedFilterTexts) {
  const domainRules = {};
  const genericRules = [];
  let parsedCount = 0;
  let skippedCount = 0;

  for (const [dom, list] of Object.entries(CURATED_SOCIAL_PROCEDURAL)) {
    domainRules[dom] = list.map((r) => ({ ...r }));
    parsedCount += list.length;
  }

  for (const { text } of taggedFilterTexts) {
    const lines = text.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('!') || line.startsWith('[')) continue;
      if (line.includes('##+js(') || line.includes('#%#') || line.includes('#$#') || line.includes('#@#')) continue;

      const isExtended = line.includes('#?#');
      const hasProcToken =
        isExtended ||
        (line.includes('##') &&
          (line.includes(':has-text(') ||
            line.includes(':-abp-contains(') ||
            line.includes(':upward(') ||
            line.includes(':remove(') ||
            line.includes(':style(') ||
            line.includes(':remove-attr(') ||
            line.includes(':matches-css(')));
      if (!hasProcToken) continue;

      const sep = isExtended ? '#?#' : '##';
      const sepIdx = line.indexOf(sep);
      const domPart = line.slice(0, sepIdx).trim();
      const bodyPart = line.slice(sepIdx + sep.length).trim();

      const parsed = parseProceduralSelector(bodyPart);
      if (!parsed) {
        skippedCount += 1;
        continue;
      }

      if (!domPart) {
        genericRules.push(parsed);
        parsedCount += 1;
        continue;
      }

      const doms = domPart.split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
      let added = false;
      for (const dom of doms) {
        if (dom.startsWith('~') || dom.includes('*')) continue;
        if (!domainRules[dom]) domainRules[dom] = [];
        domainRules[dom].push(parsed);
        added = true;
      }
      if (added) parsedCount += 1;
      else skippedCount += 1;
    }
  }

  return {
    generic: genericRules.slice(0, 120),
    domains: domainRules,
    stats: {
      parsed: parsedCount,
      domains: Object.keys(domainRules).length,
      generic: Math.min(genericRules.length, 120),
      skipped: skippedCount,
    },
  };
}

export function extractAndBundleScriptlets(taggedFilterTexts) {
  const fnSources = new Map(); // name -> fn.toString()
  const domainRules = {}; // domain -> Array<[name, args]>
  const genericRules = []; // Array<[name, args]>
  const exceptions = {}; // domain -> Array<string> (signature "name:JSON.stringify(args)")
  const seenGeneric = new Set();
  const seenDomainCalls = new Map();
  let parsedCount = 0;
  let skippedCount = 0;

  const isYouTubeDomain = (dom) => dom === 'youtube.com' || dom.endsWith('.youtube.com');

  for (const { text } of taggedFilterTexts) {
    const lines = text.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('!') || line.startsWith('[')) continue;
      if (
        !line.includes('##+js(') &&
        !line.includes('#@#+js(') &&
        !line.includes('#%#//scriptlet') &&
        !line.includes('#@#%#//scriptlet')
      ) {
        continue;
      }

      let converted;
      try {
        converted = convertScriptletToAdg(line);
      } catch {
        skippedCount += 1;
        continue;
      }

      const candidates = Array.isArray(converted) ? converted : [converted];
      for (const adgLine of candidates) {
        let parsed;
        try {
          parsed = CosmeticRuleParser.parse(adgLine);
        } catch {
          skippedCount += 1;
          continue;
        }
        if (!parsed || parsed.type !== CosmeticRuleType.ScriptletInjectionRule) {
          skippedCount += 1;
          continue;
        }

        const isException = Boolean(parsed.exception);
        const domains = parsed.domains?.children ?? [];

        for (const call of parsed.body?.children ?? []) {
          const rawName = call.children?.[0]?.value ?? '';
          const name = QuoteUtils.removeQuotes(rawName);
          if (!name) {
            skippedCount += 1;
            continue;
          }
          const fn = scriptlets.getScriptletFunction(name);
          if (typeof fn !== 'function') {
            skippedCount += 1;
            continue;
          }

          const args = (call.children ?? []).slice(1).map((a) => QuoteUtils.removeQuotes(a.value ?? ''));
          const sig = `${name}:${JSON.stringify(args)}`;
          if (!isException && !fnSources.has(name)) {
            fnSources.set(name, fn.toString());
          }

          if (domains.length === 0) {
            if (!isException && !seenGeneric.has(sig)) {
              seenGeneric.add(sig);
              genericRules.push([name, args]);
              parsedCount += 1;
            }
            continue;
          }

          const positiveDomains = [];
          const excludedDomains = [];
          for (const d of domains) {
            const val = d.value?.toLowerCase();
            if (!val || val.includes('*') || isYouTubeDomain(val)) continue;
            if (d.exception) excludedDomains.push(val);
            else positiveDomains.push(val);
          }

          if (positiveDomains.length === 0 && excludedDomains.length > 0 && !isException) {
            if (!seenGeneric.has(sig)) {
              seenGeneric.add(sig);
              genericRules.push([name, args]);
              parsedCount += 1;
            }
            for (const exDom of excludedDomains) {
              if (!exceptions[exDom]) exceptions[exDom] = [];
              if (!exceptions[exDom].includes(sig)) exceptions[exDom].push(sig);
            }
            continue;
          }

          for (const posDom of positiveDomains) {
            if (isException) {
              if (!exceptions[posDom]) exceptions[posDom] = [];
              if (!exceptions[posDom].includes(sig)) exceptions[posDom].push(sig);
            } else {
              if (!domainRules[posDom]) {
                domainRules[posDom] = [];
                seenDomainCalls.set(posDom, new Set());
              }
              if (!seenDomainCalls.get(posDom).has(sig)) {
                seenDomainCalls.get(posDom).add(sig);
                domainRules[posDom].push([name, args]);
                parsedCount += 1;
              }
            }
          }

          for (const exDom of excludedDomains) {
            if (!exceptions[exDom]) exceptions[exDom] = [];
            if (!exceptions[exDom].includes(sig)) exceptions[exDom].push(sig);
          }
        }
      }
    }
  }

  const registryEntries = [...fnSources.entries()]
    .map(([name, src]) => `${JSON.stringify(name)}: ${src}`)
    .join(',\n');

  const bundleSource = `// Auto-generated by build/compile-rules.mjs — MV3 static scriptlet bundle (zero eval)
(() => {
  if (window.__shadowBlockerScriptletsActive || !/^https?:$/i.test(location.protocol)) return;
  window.__shadowBlockerScriptletsActive = true;

  const REGISTRY = {
${registryEntries}
  };
  const GENERIC = ${JSON.stringify(genericRules)};
  const DOMAINS = ${JSON.stringify(domainRules)};
  const EXCEPTIONS = ${JSON.stringify(exceptions)};

  const host = (location.hostname || '').toLowerCase();
  if (!host) return;

  const parts = host.split('.');
  const hierarchy = parts.length <= 1
    ? [host]
    : Array.from({ length: parts.length - 1 }, (_, i) => parts.slice(i).join('.'));

  const blockedSigs = new Set();
  for (const candidate of hierarchy) {
    const exList = EXCEPTIONS[candidate];
    if (exList) {
      for (let i = 0; i < exList.length; i += 1) blockedSigs.add(exList[i]);
    }
  }

  const queue = [...GENERIC];
  for (const candidate of hierarchy) {
    const entries = DOMAINS[candidate];
    if (entries) {
      for (let i = 0; i < entries.length; i += 1) queue.push(entries[i]);
    }
  }

  const executed = new Set();
  for (let i = 0; i < queue.length; i += 1) {
    const [name, args] = queue[i];
    const sig = name + ':' + JSON.stringify(args);
    if (blockedSigs.has(sig) || executed.has(sig)) continue;
    executed.add(sig);

    const fn = REGISTRY[name];
    if (typeof fn !== 'function') continue;
    try {
      fn({
        name,
        args,
        engine: 'extension',
        version: '1.0.0',
        verbose: false,
        domainName: host,
      }, args);
    } catch {
      // Isolate scriptlet failure per rule
    }
  }
})();
`;

  new vm.Script(bundleSource);

  return {
    bundleSource,
    stats: {
      parsed: parsedCount,
      uniqueFunctions: fnSources.size,
      domains: Object.keys(domainRules).length,
      generic: genericRules.length,
      skipped: skippedCount,
    },
  };
}

/**
 * Formats an array of validated CSS selectors into standalone CSS rules so a
 * single browser quirk never invalidates unrelated selectors.
 */
export function buildCssPayload(selectors) {
  return selectors.map((sel) => `${sel}{display:none!important}`).join('\n');
}

/**
 * Offsets rule IDs by a base value and verifies every rule ID is a positive integer.
 */
export function assignRuleIds(rules, offset = 0) {
  const seen = new Set();
  return rules.map((rule, index) => {
    const id = offset + index + 1;
    if (seen.has(id)) {
      throw new Error(`Duplicate rule ID detected: ${id}`);
    }
    seen.add(id);
    return { ...rule, id };
  });
}

/**
 * Validates that a DNR ruleset obeys Chrome MV3 structural & quota constraints.
 */
export function validateDnrRuleset(rules, { maxRules = 330000, maxRegexRules = 1000 } = {}) {
  const seenIds = new Set();
  let regexCount = 0;

  for (const rule of rules) {
    if (!Number.isInteger(rule.id) || rule.id < 1) {
      throw new Error(`Invalid DNR rule id: ${rule.id}`);
    }
    if (seenIds.has(rule.id)) {
      throw new Error(`Duplicate DNR rule id: ${rule.id}`);
    }
    seenIds.add(rule.id);

    if (!rule.action?.type) {
      throw new Error(`Missing action.type on rule ${rule.id}`);
    }
    if (!rule.condition || typeof rule.condition !== 'object') {
      throw new Error(`Missing condition on rule ${rule.id}`);
    }
    if (rule.condition.regexFilter) {
      regexCount += 1;
    }
  }

  if (rules.length > maxRules) {
    throw new Error(`Ruleset exceeds maxRules (${rules.length} > ${maxRules})`);
  }
  if (regexCount > maxRegexRules) {
    throw new Error(`Ruleset exceeds maxRegexRules (${regexCount} > ${maxRegexRules})`);
  }

  return { count: rules.length, regexCount };
}

/**
 * Curated high-priority redirect rules so broken third-party ad SDK calls
 * resolve cleanly to local no-op stubs instead of stalling page scripts.
 */
export function buildCuratedRedirectsRuleset(idOffset = 300000) {
  const raw = [
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/googlesyndication-adsbygoogle.js' },
      },
      condition: {
        urlFilter: '||pagead2.googlesyndication.com/pagead/js/adsbygoogle.js',
        resourceTypes: ['script'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/googletagservices-gpt.js' },
      },
      condition: {
        urlFilter: '||securepubads.g.doubleclick.net/tag/js/gpt.js',
        resourceTypes: ['script'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/googletagservices-gpt.js' },
      },
      condition: {
        urlFilter: '||www.googletagservices.com/tag/js/gpt.js',
        resourceTypes: ['script'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/google-ima3.js' },
      },
      condition: {
        urlFilter: '||imasdk.googleapis.com/js/sdkloader/ima3.js',
        resourceTypes: ['script'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/google-analytics.js' },
      },
      condition: {
        urlFilter: '||www.google-analytics.com/analytics.js',
        resourceTypes: ['script'],
      },
    },
    // YouTube anti-detection redirects: return clean 200 OK local stubs instead
    // of net::ERR_BLOCKED_BY_CLIENT on YouTube ad-bait & telemetry checks.
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/youtube-ad-status.js' },
      },
      condition: {
        urlFilter: '||static.doubleclick.net/instream/ad_status.js',
        initiatorDomains: ['youtube.com'],
        resourceTypes: ['script'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/noopjs.js' },
      },
      condition: {
        urlFilter: '||googleads.g.doubleclick.net/pagead/',
        initiatorDomains: ['youtube.com'],
        resourceTypes: ['script'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/noopjson.json' },
      },
      condition: {
        urlFilter: '||googleads.g.doubleclick.net/pagead/',
        initiatorDomains: ['youtube.com'],
        resourceTypes: ['xmlhttprequest', 'other'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/1x1-transparent.gif' },
      },
      condition: {
        urlFilter: '||googleads.g.doubleclick.net/pagead/',
        initiatorDomains: ['youtube.com'],
        resourceTypes: ['image', 'ping'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/googlesyndication-adsbygoogle.js' },
      },
      condition: {
        urlFilter: '||pagead2.googlesyndication.com/pagead/',
        initiatorDomains: ['youtube.com'],
        resourceTypes: ['script'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/noopjson.json' },
      },
      condition: {
        urlFilter: '||pagead2.googlesyndication.com/pagead/',
        initiatorDomains: ['youtube.com'],
        resourceTypes: ['xmlhttprequest', 'other'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/1x1-transparent.gif' },
      },
      condition: {
        urlFilter: '||pagead2.googlesyndication.com/pagead/',
        initiatorDomains: ['youtube.com'],
        resourceTypes: ['image', 'ping'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/noopjs.js' },
      },
      condition: {
        urlFilter: '||youtube.com/pagead/',
        initiatorDomains: ['youtube.com'],
        resourceTypes: ['script'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/noopjson.json' },
      },
      condition: {
        urlFilter: '||youtube.com/pagead/',
        initiatorDomains: ['youtube.com'],
        resourceTypes: ['xmlhttprequest', 'other'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/1x1-transparent.gif' },
      },
      condition: {
        urlFilter: '||youtube.com/pagead/',
        initiatorDomains: ['youtube.com'],
        resourceTypes: ['image', 'ping'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/noopjson.json' },
      },
      condition: {
        urlFilter: '||youtube.com/youtubei/v1/player/ad_break',
        initiatorDomains: ['youtube.com'],
        resourceTypes: ['xmlhttprequest', 'other'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/noopjson.json' },
      },
      condition: {
        urlFilter: '||youtube.com/get_midroll_info',
        initiatorDomains: ['youtube.com'],
        resourceTypes: ['xmlhttprequest', 'other'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/1x1-transparent.gif' },
      },
      condition: {
        urlFilter: '||youtube.com/api/stats/ads',
        initiatorDomains: ['youtube.com'],
        resourceTypes: ['xmlhttprequest', 'image', 'ping', 'other'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/1x1-transparent.gif' },
      },
      condition: {
        urlFilter: '||youtube.com/api/stats/qoe?*event=streamingstats',
        initiatorDomains: ['youtube.com'],
        resourceTypes: ['xmlhttprequest', 'image', 'ping', 'other'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/1x1-transparent.gif' },
      },
      condition: {
        urlFilter: '||youtube.com/pcs/activeview',
        initiatorDomains: ['youtube.com'],
        resourceTypes: ['xmlhttprequest', 'image', 'ping', 'other'],
      },
    },
    {
      priority: 2000000,
      action: {
        type: 'redirect',
        redirect: { extensionPath: '/resources/1x1-transparent.gif' },
      },
      condition: {
        urlFilter: '||youtube.com/ptracking',
        initiatorDomains: ['youtube.com'],
        resourceTypes: ['xmlhttprequest', 'image', 'ping', 'other'],
      },
    },
  ];
  return assignRuleIds(raw, idOffset);
}

async function syncRedirectResources(allRulesets) {
  await fs.mkdir(RESOURCES_DIR, { recursive: true });
  const neededFiles = new Set(CORE_STUBS);

  for (const rules of allRulesets) {
    for (const rule of rules) {
      const extPath = rule.action?.redirect?.extensionPath;
      if (extPath?.startsWith('/resources/')) {
        neededFiles.add(path.basename(extPath));
      }
    }
  }

  for (const filename of neededFiles) {
    const dst = path.join(RESOURCES_DIR, filename);
    if (CUSTOM_LOCAL_STUBS.has(filename)) {
      await fs.access(dst);
      continue;
    }
    const src = path.join(SCRIPTLET_REDIRECTS_DIR, filename);
    try {
      await fs.copyFile(src, dst);
    } catch (err) {
      throw new Error(`Missing redirect resource '${filename}' in ${SCRIPTLET_REDIRECTS_DIR}: ${err.message}`);
    }
  }
  return neededFiles.size;
}

export async function compileAllRules({ compact = process.argv.includes('--compact') } = {}) {
  const config = JSON.parse(await fs.readFile(SOURCES_PATH, 'utf8'));
  await fs.mkdir(RULESETS_DIR, { recursive: true });

  const converter = new FilterConverter();
  const compiledRulesets = [];
  const taggedTexts = [];
  const summary = {
    generatedAt: new Date().toISOString(),
    compactMode: Boolean(compact),
    rulesets: {},
    totalRules: 0,
    totalRegexRules: 0,
  };

  const allCategoryData = [];
  const allRawTexts = [];
  for (const [category, spec] of Object.entries(config.categories)) {
    const filters = [];
    for (const list of spec.lists) {
      const filePath = path.join(CACHE_DIR, `${category}-${list.id}.txt`);
      const text = await fs.readFile(filePath, 'utf8');
      filters.push(new Filter(list.id, text));
      taggedTexts.push({ category, text });
      allRawTexts.push(text);
    }
    allCategoryData.push({ category, spec, filters });
  }
  const consensusMap = buildDomainConsensusMap(allRawTexts);

  for (const { spec, filters } of allCategoryData) {
    const [conversion] = await converter.convert(filters, {
      combine: true,
      resourcesPath: '/resources',
      maxNumberOfRules: Math.max(spec.maxNumberOfRules, 350000),
      maxNumberOfRegexpRules: spec.maxNumberOfRegexpRules,
      maxNumberOfUnsafeRules: spec.maxNumberOfUnsafeRules,
    });

    const rawRules = conversion.ruleset
      .getDeclarativeRules()
      .filter((r) => r.action?.redirect?.extensionPath !== '/resources/undefined');

    // Add curated audio/mobile/social/telemetry/CMP gaps missing from upstream lists (all safely thirdParty-scoped)
    if (spec.rulesetId === 'ads') {
      for (const dom of [
        'ads.tritondigital.com',
        'admob.googleapis.com',
        'ironsource.mobi',
        'ads.huawei.com',
        'ngfts.lge.com',
        'smartclip.com',
        'dai.google.com',
        'tkqlhce.com',
      ]) {
        rawRules.push({
          priority: 101,
          action: { type: 'block' },
          condition: { urlFilter: `||${dom}^`, domainType: 'thirdParty' },
        });
      }
    } else if (spec.rulesetId === 'privacy') {
      for (const dom of [
        'snap.licdn.com',
        'tagmanager.google.com',
        'app.posthog.com',
        'eu.posthog.com',
        'rudderstack.com',
        'xp.apple.com',
        'pi.pardot.com',
        'pixel.mailchimp.com',
        't.yesware.com',
        'cdn.dynamicyield.com',
        'clientstream.launchdarkly.com',
        'firebase-settings.crashlytics.com',
        'browser.sentry-cdn.com',
        'static.klaviyo.com',
        'a.klaviyo.com',
      ]) {
        rawRules.push({
          priority: 101,
          action: { type: 'block' },
          condition: { urlFilter: `||${dom}^`, domainType: 'thirdParty' },
        });
      }
      rawRules.push(
        {
          priority: 101,
          action: { type: 'block' },
          condition: { urlFilter: '||vk.com/rtrg', domainType: 'thirdParty' },
        },
        {
          priority: 101,
          action: { type: 'block' },
          condition: {
            urlFilter: '||click.mailchimp.com^',
            domainType: 'thirdParty',
            excludedResourceTypes: ['main_frame'],
          },
        },
      );
    } else if (spec.rulesetId === 'annoyances') {
      for (const dom of [
        'widgets.pinterest.com',
        'fundingchoicesmessages.google.com',
        'api.onesignal.com',
      ]) {
        rawRules.push({
          priority: 101,
          action: { type: 'block' },
          condition: { urlFilter: `||${dom}^`, domainType: 'thirdParty' },
        });
      }
    }

    let finalRawRules = rawRules;
    let maxAllowedRules = spec.maxNumberOfRules;

    if (spec.rulesetId === 'security') {
      maxAllowedRules = compact && COMPACT_RULE_BUDGETS.security
        ? COMPACT_RULE_BUDGETS.security
        : 95000;
      finalRawRules = expandAndTrimSecurityRules(rawRules, maxAllowedRules, consensusMap);
    } else {
      if (compact && COMPACT_RULE_BUDGETS[spec.rulesetId]) {
        maxAllowedRules = COMPACT_RULE_BUDGETS[spec.rulesetId];
      }
      if (finalRawRules.length > maxAllowedRules) {
        finalRawRules = trimRulesForCompactBudget(finalRawRules, maxAllowedRules, [], consensusMap);
      }
    }

    const rules = assignRuleIds(finalRawRules, spec.idOffset);
    const stats = validateDnrRuleset(rules, {
      maxRules: maxAllowedRules,
      maxRegexRules: spec.maxNumberOfRegexpRules,
    });

    compiledRulesets.push(rules);
    await fs.writeFile(path.join(RULESETS_DIR, `${spec.rulesetId}.json`), JSON.stringify(rules));

    summary.rulesets[spec.rulesetId] = {
      rules: stats.count,
      regexRules: stats.regexCount,
      errors: conversion.errors.length,
      limitations: conversion.limitations.map((l) => l.message),
    };
    summary.totalRules += stats.count;
    summary.totalRegexRules += stats.regexCount;
  }

  const redirects = buildCuratedRedirectsRuleset(300000);
  const redirectStats = validateDnrRuleset(redirects, { maxRules: 500, maxRegexRules: 0 });
  compiledRulesets.push(redirects);
  await fs.writeFile(path.join(RULESETS_DIR, 'redirects.json'), JSON.stringify(redirects));
  summary.rulesets.redirects = { rules: redirectStats.count, regexRules: 0, errors: 0, limitations: [] };
  summary.totalRules += redirectStats.count;

  if (summary.totalRegexRules > 1000) {
    throw new Error(`Combined static regex rules exceed Chrome MV3 limit of 1000 (${summary.totalRegexRules})`);
  }

  const copiedStubs = await syncRedirectResources(compiledRulesets);
  summary.redirectStubs = copiedStubs;

  const cosmetic = extractCosmeticRules(taggedTexts);
  await fs.writeFile(path.join(RULESETS_DIR, 'cosmetic-ads.css'), buildCssPayload(cosmetic.genericAds));
  await fs.writeFile(path.join(RULESETS_DIR, 'cosmetic-annoyances.css'), buildCssPayload(cosmetic.genericAnnoyances));
  await fs.writeFile(
    path.join(RULESETS_DIR, 'cosmetic-domains.json'),
    JSON.stringify({
      conditionalGeneric: cosmetic.conditionalGeneric,
      domains: cosmetic.domainRules,
    }),
  );
  summary.cosmetic = cosmetic.stats;

  const procedural = extractProceduralRules(taggedTexts);
  await fs.writeFile(
    path.join(RULESETS_DIR, 'procedural-rules.json'),
    JSON.stringify({
      generic: procedural.generic,
      domains: procedural.domains,
    }),
  );
  summary.procedural = procedural.stats;

  const scriptletBundle = extractAndBundleScriptlets(taggedTexts);
  await fs.writeFile(path.join(RULESETS_DIR, 'scriptlets-bundle.js'), scriptletBundle.bundleSource);
  summary.scriptlets = scriptletBundle.stats;

  await fs.writeFile(path.join(RULESETS_DIR, 'meta.json'), JSON.stringify(summary, null, 2));
  console.log('Compilation complete:', JSON.stringify(summary, null, 2));
  return summary;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await compileAllRules();
}
