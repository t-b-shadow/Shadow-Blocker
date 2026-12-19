import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import {
  extractCosmeticRules,
  isStandardCssSelector,
  validateDnrRuleset,
} from '../build/compile-rules.mjs';
import {
  DEFAULT_SETTINGS,
  getDomainHierarchy,
  getLocalDateKey,
  isDomainInList,
  normalizeDomain,
  sanitizeSettings,
  sanitizeStats,
  sanitizeSubscriptions,
} from '../src/background/storage.js';
import {
  LOCAL_STATS_KEY,
  clearLocalLifetimeStats,
  readLocalLifetimeStats,
  writeLocalLifetimeStats,
} from '../src/background/lifetime-store.js';
import {
  TRACKING_QUERY_PARAMS,
  buildDynamicRules,
  buildExcludeMatchPatterns,
  parseCustomNetworkRule,
} from '../src/background/dynamic-rules.js';
import { resolveCosmeticSelectorsForHost } from '../src/background/cosmetic-resolver.js';
import { compileCustomFilterList } from '../src/background/custom-list-compiler.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

test('manifest.json and compiled static DNR rulesets satisfy MV3 constraints', async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes('declarativeNetRequest'));
  assert.ok(manifest.permissions.includes('declarativeNetRequestFeedback'));

  let totalRules = 0;
  let totalRegexRules = 0;
  let maxStaticPriority = 0;

  for (const resource of manifest.declarative_net_request.rule_resources) {
    const filePath = path.join(ROOT_DIR, resource.path);
    const rules = JSON.parse(await fs.readFile(filePath, 'utf8'));
    const stats = validateDnrRuleset(rules);
    totalRules += stats.count;
    totalRegexRules += stats.regexCount;

    for (const rule of rules) {
      if (rule.priority > maxStaticPriority) {
        maxStaticPriority = rule.priority;
      }
      if (rule.action?.redirect?.extensionPath) {
        const stubPath = path.join(ROOT_DIR, rule.action.redirect.extensionPath.replace(/^\//, ''));
        await fs.access(stubPath);
      }
    }
  }

  assert.ok(totalRules > 50000, `Expected full compiled rulesets, got ${totalRules}`);
  assert.ok(totalRules <= 330000, `Static rules (${totalRules}) exceed 330,000 Chrome pool`);
  assert.ok(totalRegexRules <= 1000, `Regex rules (${totalRegexRules}) exceed 1,000 Chrome cap`);
  assert.ok(maxStaticPriority < 10000000, 'Dynamic allowlist priority must exceed all static rules');
});

test('extractCosmeticRules handles exceptions, domain scoping, and skips scriptlets', () => {
  const result = extractCosmeticRules([
    {
      category: 'ads',
      text: [
        '! comment',
        '##.global-ad',
        '##.contested-ad',
        'news.example.com##.site-banner',
        'safe.example.com#@#.contested-ad',
        '~allowed.org##.nag-banner',
        'example.com##+js(set-constant, x, 1)',
        'example.com#?#div:-abp-has(.sponsor)',
      ].join('\n'),
    },
    {
      category: 'annoyances',
      text: '##.cookie-wall',
    },
  ]);

  assert.ok(result.genericAds.includes('.global-ad'));
  assert.ok(!result.genericAds.includes('.contested-ad'));
  assert.ok(result.genericAnnoyances.includes('.cookie-wall'));
  assert.deepEqual(result.conditionalGeneric.ads, [
    { selector: '.contested-ad', excludedDomains: ['safe.example.com'] },
    { selector: '.nag-banner', excludedDomains: ['allowed.org'] },
  ]);
  assert.deepEqual(result.domainRules['news.example.com'].ads, ['.site-banner']);
  assert.deepEqual(result.domainRules['allowed.org'].exceptions, ['.nag-banner']);
  assert.equal(isStandardCssSelector('div:-abp-has(.ad)'), false);
  assert.equal(isStandardCssSelector('.ad-slot[data-type="banner"]'), true);
  assert.equal(isStandardCssSelector('#contents > ytd-rich-item-renderer:has(> ytd-ad-slot-renderer)'), true);
});

test('compiled cosmetic rules include YouTube sponsored selectors and youtube-main prunes ad payloads', async () => {
  const cosmeticIndex = JSON.parse(
    await fs.readFile(path.join(ROOT_DIR, 'rulesets', 'cosmetic-domains.json'), 'utf8'),
  );
  const ytAds = cosmeticIndex.domains['youtube.com']?.ads ?? [];
  assert.ok(
    ytAds.some((sel) => sel.includes('ytd-ad-slot-renderer')),
    `Expected YouTube ad-slot cosmetic rules in compiled index, got: ${JSON.stringify(ytAds)}`,
  );

  const ytMainSource = await fs.readFile(path.join(ROOT_DIR, 'src', 'content', 'youtube-main.js'), 'utf8');
  class FakeResponse {
    constructor(body, url = '') {
      this._body = body;
      this.url = url;
    }
    async json() {
      return JSON.parse(this._body);
    }
    async text() {
      return this._body;
    }
  }

  const sandboxWindow = {};
  const nativeFetchCalls = [];
  const nativeBeaconCalls = [];

  const realParse = JSON.parse;
  const realStringify = JSON.stringify;

  function FakeFetch(url) {
    nativeFetchCalls.push(url);
    return Promise.resolve(
      new FakeResponse(
        realStringify({ videoDetails: { title: 'Fetched' }, adPlacements: ['a'], playerAds: ['b'] }),
        typeof url === 'string' ? url : url.url,
      ),
    );
  }
  sandboxWindow.fetch = FakeFetch;

  FakeResponse.prototype.clone = function clone() {
    return new FakeResponse(this._body, this.url);
  };
  Object.defineProperty(FakeResponse.prototype, 'headers', {
    get() {
      return { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) };
    },
  });

  const fakeNavigator = {
    sendBeacon(url) {
      nativeBeaconCalls.push(url);
      return true;
    },
  };

  const sandbox = {
    window: sandboxWindow,
    navigator: fakeNavigator,
    JSON: { parse: realParse, stringify: realStringify },
    Response: FakeResponse,
    Object,
    Array,
    WeakSet,
    WeakMap,
    RegExp,
  };
  vm.runInNewContext(ytMainSource, sandbox);

  // Stealth checks: ad_status canary, native toString masking, and local bait short-circuiting
  assert.equal(sandboxWindow.google_ad_status, 1);
  assert.ok(sandboxWindow.fetch.toString().includes('FakeFetch'));
  assert.equal(sandbox.JSON.parse.toString(), Function.prototype.toString.call(realParse));

  const baitRes = await sandboxWindow.fetch('https://googleads.g.doubleclick.net/pagead/id');
  assert.equal(nativeFetchCalls.length, 0, 'Bait request should be short-circuited locally');
  assert.equal(await baitRes.text(), '{}');

  const beaconOk = fakeNavigator.sendBeacon('https://www.youtube.com/api/stats/ads?cpn=123', 'payload');
  assert.equal(beaconOk, true);
  assert.equal(nativeBeaconCalls.length, 0, 'Ad telemetry beacon should not leave browser');

  sandboxWindow.ytInitialPlayerResponse = {
    videoDetails: { videoId: 'abc123' },
    adPlacements: [{ adPlacementRenderer: {} }],
    playerAds: [{ playerLegacyDesktopWatchAdsRenderer: {} }],
    adSlots: [{ adSlotRenderer: {} }],
    adBreakHeartbeatParams: 'abc',
    auxiliaryUi: {
      messageRenderers: {
        enforcementMessageViewModel: { isVisible: true },
      },
    },
  };
  assert.equal('adPlacements' in sandboxWindow.ytInitialPlayerResponse, false);
  assert.equal('playerAds' in sandboxWindow.ytInitialPlayerResponse, false);
  assert.equal('adSlots' in sandboxWindow.ytInitialPlayerResponse, false);
  assert.equal('adBreakHeartbeatParams' in sandboxWindow.ytInitialPlayerResponse, false);
  assert.equal(
    sandboxWindow.ytInitialPlayerResponse.auxiliaryUi.messageRenderers.enforcementMessageViewModel,
    undefined,
  );
  assert.equal(sandboxWindow.ytInitialPlayerResponse.videoDetails.videoId, 'abc123');

  sandboxWindow.ytplayer = {
    bootstrapPlayerResponse: { videoDetails: { videoId: 'boot1' }, adPlacements: [1], adSlots: [2] },
    config: { args: { raw_player_response: { playerAds: [3], videoDetails: { videoId: 'raw1' } } } },
  };
  assert.equal(sandboxWindow.ytplayer.bootstrapPlayerResponse.adPlacements, undefined);
  assert.equal(sandboxWindow.ytplayer.bootstrapPlayerResponse.adSlots, undefined);
  assert.equal(sandboxWindow.ytplayer.config.args.raw_player_response.playerAds, undefined);

  const fetchedPlayer = await sandboxWindow.fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false');
  const fetchedJson = JSON.parse(await fetchedPlayer.text());
  assert.equal(nativeFetchCalls.length, 1);
  assert.equal(fetchedJson.videoDetails.title, 'Fetched');
  assert.equal(fetchedJson.adPlacements, undefined);
  assert.equal(fetchedJson.playerAds, undefined);

  const feedPayload = JSON.stringify({
    contents: [
      { richItemRenderer: { content: { videoRenderer: { videoId: 'keep1' } } } },
      { richItemRenderer: { content: { adSlotRenderer: { adSlotMetadata: {} } } } },
      { promotedSparklesWebRenderer: {} },
    ],
  });
  const parsedFeed = sandbox.JSON.parse(feedPayload);
  assert.equal(parsedFeed.contents.length, 1);
  assert.equal(parsedFeed.contents[0].richItemRenderer.content.videoRenderer.videoId, 'keep1');

  const playerRes = new FakeResponse(
    JSON.stringify({ videoDetails: { title: 'Video' }, adPlacements: [1], adSlots: [2] }),
    'https://www.youtube.com/youtubei/v1/player',
  );
  const prunedPlayer = await playerRes.json();
  assert.equal(prunedPlayer.videoDetails.title, 'Video');
  assert.equal(prunedPlayer.adPlacements, undefined);
  assert.equal(prunedPlayer.adSlots, undefined);
});

test('domain normalization, hierarchy, and allowlist matching work across subdomains', () => {
  assert.equal(normalizeDomain('https://Sub.Example.COM:8080/path?a=1'), 'sub.example.com');
  assert.equal(normalizeDomain('||ads.tracker.net^'), 'ads.tracker.net');
  assert.equal(normalizeDomain('bad host *'), null);

  assert.deepEqual(getDomainHierarchy('a.b.example.com'), [
    'a.b.example.com',
    'b.example.com',
    'example.com',
  ]);

  assert.equal(isDomainInList('news.example.com', ['example.com']), true);
  assert.equal(isDomainInList('notexample.com', ['example.com']), false);
});

test('parseCustomNetworkRule & buildDynamicRules prioritize allowlists and user blocks', () => {
  const domainRule = parseCustomNetworkRule('||ads.example.com^');
  assert.equal(domainRule.action.type, 'block');
  assert.deepEqual(domainRule.condition.requestDomains, ['ads.example.com']);

  const allowRule = parseCustomNetworkRule('@@||partner.example.com^');
  assert.equal(allowRule.action.type, 'allow');
  assert.deepEqual(allowRule.condition.requestDomains, ['partner.example.com']);

  const urlRule = parseCustomNetworkRule('*://cdn.example.com/ad-unit/*');
  assert.equal(urlRule.condition.urlFilter, '*://cdn.example.com/ad-unit/*');

  const settings = sanitizeSettings({
    ...DEFAULT_SETTINGS,
    features: { ...DEFAULT_SETTINGS.features, stripTrackingParams: true },
    allowlistedDomains: ['https://Site.Example/page'],
    customNetworkRules: ['tracker.bad', '!ignored'],
  });
  const subRules = compileCustomFilterList([
    '! comment',
    '0.0.0.0 localhost',
    '0.0.0.0 hosts-ad.example',
    '||sub-tracker.example^$script,third-party',
    '@@||safe-sub.example^',
    '##.sub-generic-banner',
    'news.example##.sub-site-ad',
    'news.example#@#.parent-ad',
  ].join('\n'));

  assert.equal(subRules.networkRules.length, 3);
  assert.deepEqual(subRules.cosmeticGeneric, ['.sub-generic-banner']);
  assert.deepEqual(subRules.cosmeticDomains['news.example'].hide, ['.sub-site-ad']);
  assert.deepEqual(subRules.cosmeticDomains['news.example'].exceptions, ['.parent-ad']);

  const subs = sanitizeSubscriptions([
    {
      id: 'sub_1',
      name: 'Test Sub',
      url: 'https://example.com/list.txt',
      enabled: true,
      networkRules: subRules.networkRules,
      cosmeticGeneric: subRules.cosmeticGeneric,
      cosmeticDomains: subRules.cosmeticDomains,
    },
  ]);

  const dynamic = buildDynamicRules(settings, subs);
  assert.equal(dynamic.length, 7); // 1 tracking stripper + 2 allowlist + 1 custom + 3 sub
  assert.equal(dynamic[0].id, 1);
  assert.deepEqual(dynamic[0].action.redirect.transform.queryTransform.removeParams, TRACKING_QUERY_PARAMS);
  assert.deepEqual(dynamic[0].condition.excludedRequestDomains, ['site.example']);
  assert.equal(dynamic[1].action.type, 'allowAllRequests');
  assert.equal(dynamic[1].priority, 10000000);
  assert.equal(dynamic[3].action.type, 'block');
  assert.equal(dynamic[3].priority, 3000000);
  assert.equal(dynamic[4].id, 20000);

  const ids = new Set(dynamic.map((r) => r.id));
  assert.equal(ids.size, dynamic.length, 'Dynamic rule IDs must never collide');

  const noStrip = buildDynamicRules(
    sanitizeSettings({ ...settings, features: { stripTrackingParams: false } }),
    [],
  );
  assert.equal(noStrip.some((r) => r.id === 1), false);

  const paused = buildDynamicRules({ ...settings, enabledGlobal: false }, subs);
  assert.deepEqual(paused, []);

  assert.deepEqual(buildExcludeMatchPatterns(['example.com', 'localhost']), [
    '*://example.com/*',
    '*://*.example.com/*',
    '*://localhost/*',
  ]);
});

test('resolveCosmeticSelectorsForHost respects hierarchy, exceptions, allowlist, custom rules, and subscriptions', () => {
  const index = {
    conditionalGeneric: {
      ads: [{ selector: '.contested-ad', excludedDomains: ['safe.example.com'] }],
      annoyances: [{ selector: '.cookie-overlay', excludedDomains: [] }],
    },
    domains: {
      'example.com': { ads: ['.parent-ad'] },
      'sub.example.com': { ads: ['.sub-ad'], exceptions: ['.parent-ad'] },
    },
  };

  const settings = sanitizeSettings({
    ...DEFAULT_SETTINGS,
    features: { youtubeShield: true, youtubeAutoSkip: false, unlockCookieScroll: false },
    allowlistedDomains: ['paused.org'],
    customCosmeticRules: {
      'safe.example.com': ['.user-hidden'],
    },
  });

  const subs = [
    {
      enabled: true,
      cosmeticGeneric: ['.sub-generic'],
      cosmeticDomains: {
        'sub.example.com': { hide: ['.sub-domain-hide'], exceptions: ['.contested-ad'] },
      },
    },
  ];

  const subRes = resolveCosmeticSelectorsForHost('sub.example.com', index, settings, subs);
  assert.equal(subRes.active, true);
  assert.equal(subRes.youtubeShield, true);
  assert.equal(subRes.youtubeAutoSkip, false);
  assert.equal(subRes.unlockCookieScroll, false);
  assert.ok(subRes.selectors.includes('.sub-ad'));
  assert.ok(subRes.selectors.includes('.sub-generic'));
  assert.ok(subRes.selectors.includes('.sub-domain-hide'));
  assert.ok(!subRes.selectors.includes('.parent-ad'));
  assert.ok(!subRes.selectors.includes('.contested-ad'));
  assert.ok(subRes.selectors.includes('.cookie-overlay'));

  const safeRes = resolveCosmeticSelectorsForHost('safe.example.com', index, settings);
  assert.ok(!safeRes.selectors.includes('.contested-ad'));
  assert.ok(safeRes.selectors.includes('.user-hidden'));

  const pausedRes = resolveCosmeticSelectorsForHost('app.paused.org', index, settings, subs);
  assert.equal(pausedRes.active, false);
  assert.deepEqual(pausedRes.selectors, []);

  const todayKey = getLocalDateKey(new Date('2026-12-19T12:00:00Z'));
  const stats = sanitizeStats({
    totalBlocked: 42,
    byRuleset: { ads: 30, privacy: 12 },
    dailyHistory: { [todayKey]: 42, 'invalid-date': 99, '2026-12-18': 10 },
    topDomains: { 'doubleclick.net': 25, 'tracker.io': 17 },
  });
  assert.equal(stats.totalBlocked, 42);
  assert.equal(stats.byRuleset.ads, 30);
  assert.equal(stats.dailyHistory[todayKey], 42);
  assert.equal(stats.dailyHistory['invalid-date'], undefined);
  assert.equal(stats.topDomains['doubleclick.net'], 25);

  const memMap = new Map();
  const mockLocalStorage = {
    getItem: (k) => (memMap.has(k) ? memMap.get(k) : null),
    setItem: (k, v) => memMap.set(k, String(v)),
    removeItem: (k) => memMap.delete(k),
  };

  const written = writeLocalLifetimeStats(stats, mockLocalStorage);
  assert.equal(written.totalBlocked, 42);
  assert.ok(memMap.has(LOCAL_STATS_KEY));
  assert.equal(readLocalLifetimeStats(mockLocalStorage).dailyHistory['2026-12-18'], 10);

  clearLocalLifetimeStats(mockLocalStorage);
  assert.equal(readLocalLifetimeStats(mockLocalStorage).totalBlocked, 0);
});
