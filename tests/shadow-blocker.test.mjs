import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import {
  extractAndBundleScriptlets,
  extractCosmeticRules,
  extractProceduralRules,
  isStandardCssSelector,
  parseProceduralSelector,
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
import {
  resolveCosmeticSelectorsForHost,
  resolveProceduralRulesForHost,
} from '../src/background/cosmetic-resolver.js';
import { compileCustomFilterList } from '../src/background/custom-list-compiler.js';
import { buildTargetManifest } from '../build/manifest-builder.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

test('manifest.common.json, Chrome/Firefox manifests, and compiled static DNR rulesets satisfy MV3 constraints', async () => {
  const manifest = await buildTargetManifest('chrome');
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
  const recordedTimeouts = [];
  let ssapSoughtTo = null;
  let playVideoCalls = 0;

  const mockPlayer = {
    classList: { contains: () => false },
    getStatsForNerds: () => ({ debug_info: 'SSAP, AD break' }),
    getProgressState: () => ({ current: 0.2, loaded: 15, duration: 15 }),
    seekTo(val) {
      ssapSoughtTo = val;
    },
    playVideo() {
      playVideoCalls += 1;
    },
  };
  const docListeners = new Map();
  const mockDocument = {
    getElementById(id) {
      return id === 'movie_player' ? mockPlayer : null;
    },
    addEventListener(evt, fn) {
      if (!docListeners.has(evt)) docListeners.set(evt, []);
      docListeners.get(evt).push(fn);
    },
  };

  sandboxWindow.setTimeout = function nativeStub(fn, delay) {
    recordedTimeouts.push(delay);
    return 1;
  };
  sandboxWindow.setInterval = () => 1;
  sandboxWindow.clearInterval = () => {};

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
    document: mockDocument,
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

  const midrollRes = await sandboxWindow.fetch('https://www.youtube.com/get_midroll_info');
  assert.equal(await midrollRes.text(), '{}');

  // Verify 17s stall timer acceleration (nano-stb equivalent)
  sandboxWindow.setTimeout(sandbox.Object.keys, 17000);
  sandboxWindow.setTimeout(() => {}, 2500);
  assert.equal(recordedTimeouts[0], 17);
  assert.equal(recordedTimeouts[1], 2500);

  // Verify MAIN-world SSAP server-side ad rescue
  for (const fn of docListeners.get('playing') || []) {
    fn();
  }
  assert.equal(ssapSoughtTo, 15);
  assert.equal(playVideoCalls, 1);

  // Verify youtube-dom.js only seeks within buffered seekable range
  const ytDomSource = await fs.readFile(path.resolve('src/content/youtube-dom.js'), 'utf8');
  assert.ok(ytDomSource.includes('video.seekable'));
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
  assert.equal(dynamic.length, 8); // 1 query stripper + 1 header stripper + 2 allowlist + 1 custom + 3 sub
  assert.equal(dynamic[0].id, 1);
  assert.deepEqual(dynamic[0].action.redirect.transform.queryTransform.removeParams, TRACKING_QUERY_PARAMS);
  assert.deepEqual(dynamic[0].condition.excludedRequestDomains, ['site.example']);
  assert.equal(dynamic[1].id, 2);
  assert.equal(dynamic[1].action.type, 'modifyHeaders');
  assert.equal(dynamic[2].action.type, 'allowAllRequests');
  assert.equal(dynamic[2].priority, 10000000);
  assert.equal(dynamic[4].action.type, 'block');
  assert.equal(dynamic[4].priority, 3000000);
  assert.equal(dynamic[5].id, 20000);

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
    byRuleset: { ads: 30, privacy: 12, security: 4, popups: 3 },
    dailyHistory: { [todayKey]: 42, 'invalid-date': 99, '2026-12-18': 10 },
    topDomains: { 'doubleclick.net': 25, 'tracker.io': 17 },
  });
  assert.equal(stats.totalBlocked, 42);
  assert.equal(stats.byRuleset.ads, 30);
  assert.equal(stats.byRuleset.security, 4);
  assert.equal(stats.byRuleset.popups, 3);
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

test('Batch 1: procedural rules, security interstitials, popup-guard, and notification blocker work', async () => {
  const proc1 = parseProceduralSelector('.card:has-text(Sponsored)');
  assert.equal(proc1.baseSelector, '.card');
  assert.deepEqual(proc1.ops, [{ type: 'has-text', matcher: { isRegex: false, text: 'Sponsored' } }]);

  const proc2 = parseProceduralSelector('div.item:has(span:has-text(/^Ad$/)):upward(2):remove()');
  assert.equal(proc2.baseSelector, 'div.item');
  assert.equal(proc2.ops.length, 3);
  assert.equal(proc2.ops[0].type, 'has');
  assert.equal(proc2.ops[1].steps, 2);
  assert.equal(proc2.ops[2].type, 'remove');

  const extractedProc = extractProceduralRules([
    {
      category: 'ads',
      text: 'news.example#?#article.promo:has-text(Paid Content)\nother.example#?#div:has(span:has-text(Ad))',
    },
  ]);
  assert.ok(extractedProc.domains['news.example'].length === 1);
  assert.ok(extractedProc.domains['x.com'].length >= 1);

  const procResolved = resolveProceduralRulesForHost('news.example', extractedProc, DEFAULT_SETTINGS);
  assert.equal(procResolved.active, true);
  assert.equal(procResolved.rules.length, 1);

  const securityRules = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'rulesets', 'security.json'), 'utf8'));
  assert.ok(securityRules.some((r) => r.action?.redirect?.extensionPath === '/src/blocked/blocked.html'));
  await fs.access(path.join(ROOT_DIR, 'src', 'blocked', 'blocked.html'));

  // Test popup-guard.js in vm sandbox
  const popupSource = await fs.readFile(path.join(ROOT_DIR, 'src', 'content', 'popup-guard.js'), 'utf8');
  const openedUrls = [];
  const blockedPopups = [];
  const listeners = {};
  const popupSandbox = {
    window: {
      innerWidth: 1280,
      innerHeight: 800,
      open: (u) => {
        openedUrls.push(u);
        return { real: true };
      },
      addEventListener: (ev, fn) => {
        listeners[ev] = fn;
      },
      dispatchEvent: (ev) => {
        if (ev?.type === '__shadowBlockerClientBlock') blockedPopups.push(ev.detail);
      },
    },
    document: {
      addEventListener: (ev, fn) => {
        listeners[`doc:${ev}`] = fn;
      },
    },
    location: { href: 'https://news.example/article', origin: 'https://news.example' },
    URL,
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    Element: class Element {},
    Date,
  };
  popupSandbox.window.window = popupSandbox.window;
  vm.runInNewContext(popupSource, popupSandbox);

  // Unsolicited popunder without gesture must be blocked
  const blockedRes = popupSandbox.window.open('https://popads.example/ad.html');
  assert.equal(openedUrls.length, 0);
  assert.equal(blockedPopups.length, 1);
  assert.equal(typeof blockedRes.close, 'function');

  // Trusted OAuth destination should be allowed
  const authRes = popupSandbox.window.open('https://accounts.google.com/o/oauth2/auth');
  assert.equal(openedUrls.length, 1);
  assert.equal(authRes.real, true);

  // Test distraction-guard.js auto-denies Notification.requestPermission
  const distSource = await fs.readFile(path.join(ROOT_DIR, 'src', 'content', 'distraction-guard.js'), 'utf8');
  let nativeNotifCalled = false;
  const distSandbox = {
    window: {
      addEventListener: (ev, fn) => {
        listeners[`dist:${ev}`] = fn;
      },
    },
    Notification: {
      permission: 'default',
      requestPermission: async () => {
        nativeNotifCalled = true;
        return 'granted';
      },
    },
  };
  distSandbox.window.window = distSandbox.window;
  vm.runInNewContext(distSource, distSandbox);
  const perm = await distSandbox.Notification.requestPermission();
  assert.equal(perm, 'denied');
  assert.equal(nativeNotifCalled, false);
});

test('Batch 2: scriptlets bundle compiles cleanly, runs domain scriptlets, and honors exceptions', async () => {
  const bundlePath = path.join(ROOT_DIR, 'rulesets', 'scriptlets-bundle.js');
  const bundleSource = await fs.readFile(bundlePath, 'utf8');
  assert.doesNotThrow(() => new vm.Script(bundleSource));

  const customBundle = extractAndBundleScriptlets([
    {
      category: 'ads',
      text: [
        'blocked.example##+js(set, canRunAds, true)',
        'excepted.example##+js(set, blockedFlag, true)',
        'excepted.example#@#+js(set, blockedFlag, true)',
      ].join('\n'),
    },
  ]);

  assert.equal(customBundle.stats.parsed, 2);

  const mockWin1 = {
    location: { protocol: 'https:', hostname: 'sub.blocked.example' },
    Window: { prototype: { toString: Object.prototype.toString } },
  };
  mockWin1.window = mockWin1;
  vm.runInNewContext(customBundle.bundleSource, mockWin1);
  assert.equal(mockWin1.canRunAds, true);

  const mockWin2 = {
    location: { protocol: 'https:', hostname: 'excepted.example' },
    Window: { prototype: { toString: Object.prototype.toString } },
  };
  mockWin2.window = mockWin2;
  vm.runInNewContext(customBundle.bundleSource, mockWin2);
  assert.equal(mockWin2.blockedFlag, undefined);
});

test('Batch 3: per-site policies, DNR modifyHeaders hardening, and bounce-link unwrapper', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const storage = await import('../src/background/storage.js');
  const dynamicRules = await import('../src/background/dynamic-rules.js');
  const cosmeticResolver = await import('../src/background/cosmetic-resolver.js');

  const sanitized = storage.sanitizeSettings({
    features: {
      stripTrackingHeaders: true,
      stripThirdPartyReferer: true,
      unwrapBounceLinks: true,
      autoUpdateSubscriptions: false,
    },
    sitePolicies: {
      'Example.COM': {
        noCosmetic: true,
        noPopups: true,
        block3pScripts: true,
        block3pFrames: true,
        blockRemoteFonts: true,
        ignoredUnknownFlag: true,
      },
    },
  });

  const sitePolicy = storage.getSitePolicy('example.com', sanitized.sitePolicies);
  assert.equal(sitePolicy.noCosmetic, true);
  assert.equal(sitePolicy.noPopups, true);
  assert.equal(sitePolicy.block3pScripts, true);
  assert.equal(sitePolicy.block3pFrames, true);
  assert.equal(sitePolicy.blockRemoteFonts, true);
  assert.equal(sanitized.features.autoUpdateSubscriptions, false);
  assert.equal(sanitized.features.stripThirdPartyReferer, true);

  const builtRules = dynamicRules.buildDynamicRules(sanitized, []);
  const headerTrackingRule = builtRules.find((r) => r.id === storage.DYNAMIC_ID_BASE.HEADER_TRACKING);
  const headerRefererRule = builtRules.find((r) => r.id === storage.DYNAMIC_ID_BASE.HEADER_REFERER);
  assert.ok(headerTrackingRule);
  assert.equal(headerTrackingRule.action.type, 'modifyHeaders');
  assert.ok(headerRefererRule);
  assert.equal(headerRefererRule.action.type, 'modifyHeaders');
  assert.equal(headerRefererRule.condition.domainType, 'thirdParty');

  const policyRules = builtRules.filter(
    (r) => r.id >= storage.DYNAMIC_ID_BASE.SITE_POLICY && r.id < storage.DYNAMIC_ID_BASE.USER_BLOCK,
  );
  assert.ok(policyRules.length >= 1);
  const blockedTypes = new Set(policyRules.flatMap((r) => r.condition.resourceTypes || []));
  assert.equal(blockedTypes.has('script'), true);
  assert.equal(blockedTypes.has('sub_frame'), true);
  assert.equal(blockedTypes.has('font'), true);

  const offHeaderSettings = storage.sanitizeSettings({
    features: {
      stripTrackingHeaders: false,
      stripThirdPartyReferer: false,
      stripTrackingParams: false,
    },
  });
  const offRules = dynamicRules.buildDynamicRules(offHeaderSettings, []);
  assert.equal(offRules.some((r) => r.action.type === 'modifyHeaders'), false);

  const cosmeticRes = cosmeticResolver.resolveCosmeticSelectorsForHost(
    'example.com',
    {
      domains: { 'example.com': { ads: ['.ad-box'], annoyances: ['.cookie-banner'] } },
      conditionalGeneric: { ads: [{ selector: '.generic-ad', excludedDomains: [] }], annoyances: [] },
    },
    sanitized,
    [],
  );
  assert.equal(cosmeticRes.active, true);
  assert.equal(cosmeticRes.popupBlocker, false);
  assert.equal(cosmeticRes.unwrapBounceLinks, true);
  assert.deepEqual(cosmeticRes.selectors, []);

  const proceduralRes = cosmeticResolver.resolveProceduralRulesForHost(
    'example.com',
    { generic: [{ raw: '##div:has-text(Ad)' }], domains: { 'example.com': [{ raw: 'example.com##.promo' }] } },
    sanitized,
  );
  assert.equal(proceduralRes.active, false);
  assert.deepEqual(proceduralRes.rules, []);

  // Execute classic content script link-unwrapper.js in vm
  const unwrapperSource = fs.readFileSync(
    path.resolve('src/content/link-unwrapper.js'),
    'utf8',
  );

  function makeAnchor(initialHref, extraAttrs = {}) {
    const attrs = new Map([['href', initialHref], ...Object.entries(extraAttrs)]);
    return {
      tagName: 'A',
      get href() {
        return attrs.get('href') || '';
      },
      set href(val) {
        attrs.set('href', val);
      },
      hasAttribute(name) {
        return attrs.has(name);
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      setAttribute(name, val) {
        attrs.set(name, String(val));
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      closest(sel) {
        return sel.includes('a') ? this : null;
      },
    };
  }

  const googleAnchor = makeAnchor(
    'https://www.google.com/url?q=https%3A%2F%2Ftarget.example%2Farticle%3Fid%3D7&sa=U',
    { ping: 'https://www.google.com/ping', 'data-saferedirecturl': 'https://www.google.com/url?q=https://target.example/article' },
  );
  const fbAnchor = makeAnchor('https://l.facebook.com/l.php?u=https%3A%2F%2Fsocial.example%2Fstory');

  const docListeners = new Map();
  const winListeners = new Map();
  const mockDoc = {
    documentElement: {},
    querySelectorAll() {
      return [googleAnchor, fbAnchor];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
  };
  const mockWin = {
    URL,
    document: mockDoc,
    location: { protocol: 'https:', hostname: 'www.google.com', href: 'https://www.google.com/search?q=test' },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
  };
  mockWin.window = mockWin;

  vm.runInNewContext(unwrapperSource, mockWin);
  for (const fn of winListeners.get('__shadowBlockerPageConfig') || []) {
    fn({ detail: { active: true, unwrapBounceLinks: true } });
  }
  for (const anchor of [googleAnchor, fbAnchor]) {
    for (const evtName of ['pointerdown', 'click']) {
      for (const fn of docListeners.get(evtName) || []) {
        fn({ target: anchor });
      }
    }
  }

  assert.equal(googleAnchor.getAttribute('href'), 'https://target.example/article?id=7');
  assert.equal(googleAnchor.hasAttribute('ping'), false);
  assert.equal(googleAnchor.hasAttribute('data-saferedirecturl'), false);
  assert.equal(fbAnchor.getAttribute('href'), 'https://social.example/story');
});

test('Batch 4: full ABP custom modifiers, Chrome sync chunking, regional presets, floating video shield, and manifest', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const dynamicRules = await import('../src/background/dynamic-rules.js');
  const filterUtils = await import('../src/background/filter-utils.js');
  const syncStore = await import('../src/background/sync-store.js');
  const regional = await import('../src/background/regional-lists.js');
  const cosmeticResolver = await import('../src/background/cosmetic-resolver.js');
  const storage = await import('../src/background/storage.js');

  const manifest = await buildTargetManifest('chrome');
  assert.equal(manifest.permissions.includes('contextMenus'), true);
  assert.equal(manifest.devtools_page, 'src/devtools/devtools.html');

  // 1. Custom network rules with full ABP modifiers
  const scriptRule = dynamicRules.parseCustomNetworkRule('||tracker.example^$script,third-party,domain=news.example|~trusted.example');
  assert.equal(scriptRule.action.type, 'block');
  assert.deepEqual(scriptRule.condition.requestDomains, ['tracker.example']);
  assert.equal(scriptRule.condition.domainType, 'thirdParty');
  assert.deepEqual(scriptRule.condition.resourceTypes, ['script']);
  assert.deepEqual(scriptRule.condition.initiatorDomains, ['news.example']);
  assert.deepEqual(scriptRule.condition.excludedInitiatorDomains, ['trusted.example']);

  const removeParamRule = dynamicRules.parseCustomNetworkRule('||shop.example^$removeparam=fbclid|gclid');
  assert.equal(removeParamRule.action.type, 'redirect');
  assert.deepEqual(removeParamRule.action.redirect.transform.queryTransform.removeParams, ['fbclid', 'gclid']);

  const cspRule = dynamicRules.parseCustomNetworkRule("||untrusted.example^$csp=script-src 'self'");
  assert.equal(cspRule.action.type, 'modifyHeaders');
  assert.equal(cspRule.action.responseHeaders[0].header, 'content-security-policy');
  assert.equal(cspRule.action.responseHeaders[0].operation, 'append');
  assert.equal(cspRule.action.responseHeaders[0].value, "script-src 'self'");

  const docAllowRule = dynamicRules.parseCustomNetworkRule('@@||partner.example^$document');
  assert.equal(docAllowRule.action.type, 'allowAllRequests');
  assert.equal(docAllowRule.priority, storage.RULE_PRIORITY.ALLOWLIST);

  // External subscriptions must disallow unsafe redirect/csp modifiers
  assert.equal(filterUtils.parseFilterModifiers('csp=default-src none', { allowUnsafe: false }), null);
  assert.equal(filterUtils.parseFilterModifiers('removeparam=utm_source', { allowUnsafe: false }), null);

  // 2. Chrome sync UTF-8 chunking roundtrip
  const longRules = Array.from({ length: 220 }, (_, i) => `||ad-network-${i}.example^$script,3p`);
  const syncSettings = storage.sanitizeSettings({
    allowlistedDomains: ['work.example'],
    customNetworkRules: longRules,
    customCosmeticRules: { 'site.example': ['.banner-üñîçødé'] },
    features: { autoSyncChrome: true, blockFloatingVideos: false },
  });
  const encoded = syncStore.encodeSyncChunks(syncSettings, [
    { id: 'sub_de', name: 'EasyList Germany', url: 'https://easylist-downloads.adblockplus.org/easylistgermany.txt', enabled: true },
  ]);
  assert.ok(encoded[syncStore.SYNC_META_KEY].chunks >= 2);
  for (let i = 0; i < encoded[syncStore.SYNC_META_KEY].chunks; i += 1) {
    assert.ok(Buffer.byteLength(encoded[`${syncStore.SYNC_CHUNK_PREFIX}${i}`], 'utf8') <= 7500);
  }
  const decoded = syncStore.decodeSyncChunks(encoded);
  assert.deepEqual(decoded.settings.customNetworkRules, longRules);
  assert.deepEqual(decoded.settings.customCosmeticRules, { 'site.example': ['.banner-üñîçødé'] });
  assert.equal(decoded.settings.features.blockFloatingVideos, false);
  assert.equal(decoded.subscriptions[0].name, 'EasyList Germany');

  // 3. Regional list recommendation & floating video flag
  const deRec = regional.recommendRegionalPreset('de-DE', []);
  assert.equal(deRec?.id, 'de');
  assert.equal(regional.recommendRegionalPreset('en-US', []), null);
  assert.equal(regional.recommendRegionalPreset('de-DE', [{ url: deRec.url }]), null);

  const cosmeticDefault = cosmeticResolver.resolveCosmeticSelectorsForHost('example.com', {}, storage.sanitizeSettings({}), []);
  assert.equal(cosmeticDefault.blockFloatingVideos, true);
  const cosmeticDisabledVideo = cosmeticResolver.resolveCosmeticSelectorsForHost('example.com', {}, syncSettings, []);
  assert.equal(cosmeticDisabledVideo.blockFloatingVideos, false);

  // 4. Standalone full-screen logger retired; dedicated Live Logger tab shows latest 20 + DevTools link
  assert.equal(fs.existsSync(path.resolve('src/logger')), false);
  const optionsHtml = fs.readFileSync(path.resolve('src/options/options.html'), 'utf8');
  const optionsJs = fs.readFileSync(path.resolve('src/options/options.js'), 'utf8');
  assert.ok(optionsHtml.includes('data-tab="logger"'));
  assert.ok(optionsHtml.includes('data-panel="logger"'));
  assert.ok(optionsHtml.includes('id="dashboard-logger-card"'));
  assert.ok(optionsHtml.includes('id="dashboard-log-tbody"'));
  assert.ok(optionsHtml.includes('id="show-full-logger-link"'));
  assert.ok(optionsJs.includes('.slice(0, 20)'));

  // Validate container tag balance across every HTML page so tabs can never merge
  for (const rel of ['src/options/options.html', 'src/popup/popup.html', 'src/blocked/blocked.html', 'src/devtools/panel.html']) {
    const html = fs.readFileSync(path.resolve(rel), 'utf8');
    for (const tag of ['div', 'section', 'main', 'aside', 'header', 'footer', 'table', 'thead', 'tbody', 'details']) {
      const opens = (html.match(new RegExp(`<${tag}(?:\\s|>)`, 'gi')) || []).length;
      const closes = (html.match(new RegExp(`</${tag}>`, 'gi')) || []).length;
      assert.equal(opens, closes, `${rel}: mismatched <${tag}> (${opens}) vs </${tag}> (${closes})`);
    }
  }
});

test('Batch 5: commands, JS/WebRTC/ETag stealth, hostMatrix, /regex/, $badfilter, :style(), :remove-attr(), --compact, quick-fixes', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const storage = await import('../src/background/storage.js');
  const dynamicRules = await import('../src/background/dynamic-rules.js');
  const cosmeticResolver = await import('../src/background/cosmetic-resolver.js');
  const proceduralParser = await import('../src/background/procedural-parser.js');
  const quickFixesMod = await import('../src/background/quick-fixes.js');
  const compileMod = await import('../build/compile-rules.mjs');

  const manifest = await buildTargetManifest('chrome');
  assert.equal(manifest.permissions.includes('contentSettings'), true);
  assert.equal(manifest.permissions.includes('privacy'), true);
  assert.ok(manifest.commands['launch-zapper']);
  assert.ok(manifest.commands['launch-picker']);
  assert.ok(manifest.commands['toggle-site-pause']);

  // 1. Storage sanitization for JS block, WebRTC, ETag, Quick Fixes, and 3p Host Matrix
  const s5 = storage.sanitizeSettings({
    sitePolicies: {
      'Example.COM': { blockJavascript: true },
    },
    hostMatrix: {
      'News.Example': {
        'Tracker.Net': 'block',
        'CDN.Safe': 'allow',
        'Bad.Mode': 'unknown',
      },
    },
    features: {
      stripEtagHeaders: true,
      blockWebRtcLeak: true,
      autoSyncQuickFixes: true,
    },
    customNetworkRules: [
      '/ad[_-]banner\\d+\\.js$/$script,3p',
      '/(?!unsupported)lookahead/',
      '||cancelled.example^$script',
      '||cancelled.example^$badfilter',
      '||kept.example^',
    ],
    customCosmeticRules: {
      'example.com': [
        '.static-ad',
        'body:style(overflow: auto !important)',
        'div[data-lock]:remove-attr(data-lock)',
      ],
    },
  });

  assert.equal(storage.getSitePolicy('example.com', s5.sitePolicies).blockJavascript, true);
  assert.equal(s5.hostMatrix['news.example']['tracker.net'], 'block');
  assert.equal(s5.hostMatrix['news.example']['cdn.safe'], 'allow');
  assert.equal(s5.hostMatrix['news.example']['bad.mode'], undefined);
  assert.equal(s5.features.stripEtagHeaders, true);
  assert.equal(s5.features.blockWebRtcLeak, true);

  // 2. /regex/ & $badfilter & HOST_MATRIX & HEADER_ETAG & QUICK_FIXES DNR building
  assert.equal(dynamicRules.parseCustomNetworkRule('/(?!unsupported)lookahead/'), null);
  const regexParsed = dynamicRules.parseCustomNetworkRule('/ad[_-]banner\\d+\\.js$/$script,3p');
  assert.equal(regexParsed.condition.regexFilter, 'ad[_-]banner\\d+\\.js$');
  assert.equal(regexParsed.condition.domainType, 'thirdParty');
  assert.deepEqual(regexParsed.condition.resourceTypes, ['script']);

  const parsedBadfilter = dynamicRules.parseCustomNetworkRule('||cancelled.example^$badfilter');
  assert.equal(parsedBadfilter.isBadfilter, true);

  const qf = quickFixesMod.parseQuickFixesText([
    'www.youtube.com##+js(nano-stb, [native code], 17000, 0.001)',
    'youtube.com##+js(json-prune, adPlacements customNewSlot)',
    '||hotfix-tracker.example^$script,3p',
    'www.youtube.com#?#div:has-text(Sponsored)',
  ].join('\n'));

  assert.equal(qf.networkRules.length, 1);
  assert.equal(qf.proceduralDomains['www.youtube.com']?.length, 1);
  assert.ok(qf.ytHints.extraPruneKeys.includes('customNewSlot'));
  assert.equal(qf.ytHints.nanoTimerHint.maxDelayMs, 20000);

  const built = dynamicRules.buildDynamicRules(s5, [], qf);
  const etagRule = built.find((r) => r.id === storage.DYNAMIC_ID_BASE.HEADER_ETAG);
  assert.ok(etagRule);
  assert.equal(etagRule.action.type, 'modifyHeaders');
  assert.equal(etagRule.condition.domainType, 'thirdParty');

  const matrixBlock = built.find((r) => r.priority === storage.RULE_PRIORITY.HOST_MATRIX_BLOCK);
  const matrixAllow = built.find((r) => r.priority === storage.RULE_PRIORITY.HOST_MATRIX_ALLOW);
  assert.deepEqual(matrixBlock.condition.requestDomains, ['tracker.net']);
  assert.deepEqual(matrixAllow.condition.requestDomains, ['cdn.safe']);

  // cancelled.example must be suppressed by $badfilter, kept.example must remain
  assert.equal(built.some((r) => r.condition?.requestDomains?.includes('cancelled.example')), false);
  assert.equal(built.some((r) => r.condition?.requestDomains?.includes('kept.example')), true);
  assert.equal(built.some((r) => r.condition?.regexFilter === 'ad[_-]banner\\d+\\.js$'), true);
  assert.equal(
    built.some((r) => r.id === storage.DYNAMIC_ID_BASE.QUICK_FIXES && r.condition?.requestDomains?.includes('hotfix-tracker.example')),
    true,
  );

  // 3. :style() and :remove-attr() parsing, resolving, and VM execution
  const styleRuleParsed = proceduralParser.parseProceduralSelector('body:style(overflow: auto !important)');
  assert.equal(styleRuleParsed.baseSelector, 'body');
  assert.equal(styleRuleParsed.ops[0].type, 'style');

  const removeAttrParsed = proceduralParser.parseProceduralSelector('div[data-lock]:remove-attr(data-lock)');
  assert.equal(removeAttrParsed.ops[0].type, 'remove-attr');

  const cosRes = cosmeticResolver.resolveCosmeticSelectorsForHost('example.com', {}, s5, [], qf);
  assert.deepEqual(cosRes.styleRules, [{ selector: 'body', cssText: 'overflow: auto !important' }]);
  assert.ok(cosRes.selectors.includes('.static-ad'));
  assert.equal(cosRes.ytHints.nanoTimerHint.factor, 0.001);

  const procRes = cosmeticResolver.resolveProceduralRulesForHost('example.com', { generic: [], domains: {} }, s5, qf);
  assert.equal(procRes.rules.length, 1);
  assert.equal(procRes.rules[0].ops[0].type, 'remove-attr');

  // Execute procedural.js with :remove-attr() & chained :has-text():style()
  const procSource = fs.readFileSync(path.resolve('src/content/procedural.js'), 'utf8');
  class FakeEl {
    constructor(text, attrs = {}) {
      this.textContent = text;
      this._attrs = new Map(Object.entries(attrs));
      this.dataset = {};
      this.styleProps = new Map();
      this.style = {
        setProperty: (k, v, prio) => this.styleProps.set(k, { v, prio }),
      };
    }
    getAttributeNames() {
      return [...this._attrs.keys()];
    }
    removeAttribute(name) {
      this._attrs.delete(name);
    }
  }
  const lockedEl = new FakeEl('Promo', { 'data-lock': '1' });
  const styledEl = new FakeEl('Sponsored Card');
  const mockDoc = {
    body: {},
    documentElement: {},
    querySelectorAll(sel) {
      if (sel === 'div[data-lock]') return [lockedEl];
      if (sel === '.card') return [styledEl];
      return [];
    },
  };
  const procWin = {
    location: { protocol: 'https:', hostname: 'example.com' },
    document: mockDoc,
    HTMLElement: FakeEl,
    MutationObserver: class { observe() {} },
    setTimeout,
    chrome: {
      runtime: {
        lastError: null,
        sendMessage(_msg, cb) {
          cb({
            ok: true,
            active: true,
            rules: [
              removeAttrParsed,
              proceduralParser.parseProceduralSelector('.card:has-text(Sponsored):style(opacity: 0.25 !important)'),
            ],
          });
        },
      },
    },
  };
  procWin.window = procWin;
  vm.runInNewContext(procSource, procWin);
  assert.equal(lockedEl._attrs.has('data-lock'), false);
  assert.deepEqual(styledEl.styleProps.get('opacity'), { v: '0.25', prio: 'important' });

  // 4. Compact 30k budget ceiling check
  const compactSum = Object.values(compileMod.COMPACT_RULE_BUDGETS).reduce((a, b) => a + b, 0);
  assert.ok(compactSum <= 29950);
  const sampleRules = [
    { id: 1, action: { type: 'block' } },
    { id: 2, action: { type: 'allow' } },
    { id: 3, action: { type: 'block' } },
  ];
  const trimmed = compileMod.trimRulesForCompactBudget(sampleRules, 2);
  assert.equal(trimmed.length, 2);
  assert.equal(trimmed[0].action.type, 'allow');
});

test('Cross-browser architecture: Chrome dev/cws & Firefox manifests, platform adapters, and dynamic quota capping', async () => {
  const chromePlatform = await import('../chrome/platform.js');
  const firefoxPlatform = await import('../firefox/platform.js');
  const dynamicRules = await import('../src/background/dynamic-rules.js');

  const [chromeManifest, cwsManifest, firefoxManifest] = await Promise.all([
    buildTargetManifest('chrome'),
    buildTargetManifest('chrome-cws'),
    buildTargetManifest('firefox'),
  ]);

  // 1. Target manifests isolate Chrome vs CWS vs Firefox differences cleanly
  assert.equal(chromeManifest.background.service_worker, 'src/background/service-worker.js');
  assert.equal(chromeManifest.permissions.includes('contentSettings'), true);
  assert.equal(chromeManifest.permissions.includes('declarativeNetRequestFeedback'), true);

  assert.equal(cwsManifest.background.service_worker, 'src/background/service-worker.js');
  assert.equal(cwsManifest.permissions.includes('contentSettings'), true);
  assert.equal(cwsManifest.permissions.includes('declarativeNetRequestFeedback'), false);

  assert.deepEqual(firefoxManifest.background.scripts, ['src/background/service-worker.js']);
  assert.equal(firefoxManifest.background.service_worker, undefined);
  assert.ok(firefoxManifest.browser_specific_settings?.gecko?.id);
  assert.equal(firefoxManifest.permissions.includes('privacy'), true);
  assert.equal(firefoxManifest.permissions.includes('webRequest'), true);
  assert.equal(firefoxManifest.permissions.includes('webRequestBlocking'), false);
  assert.equal(firefoxManifest.permissions.includes('contentSettings'), false);
  assert.equal(firefoxManifest.permissions.includes('declarativeNetRequestFeedback'), false);
  assert.deepEqual(firefoxManifest.commands, chromeManifest.commands);
  assert.deepEqual(firefoxManifest.content_scripts, chromeManifest.content_scripts);

  // 2. Chrome & Firefox platform adapters adapt APIs safely
  const jsSets = [];
  const fakeChromeExt = {
    runtime: { lastError: null },
    contentSettings: {
      javascript: {
        clear: (_opts, cb) => cb(),
        set: (rule, cb) => { jsSets.push(rule); cb(); },
      },
    },
    privacy: { network: { webRTCIPHandlingPolicy: { set: (_opts, cb) => cb(), clear: (_opts, cb) => cb() } } },
    declarativeNetRequest: {
      onRuleMatchedDebug: {},
      testMatchOutcome: async () => ({ matchedRules: [{ ruleId: 1 }] }),
      getMatchedRules: async () => ({ rulesMatchedInfo: [{ ruleId: 1 }, { ruleId: 2 }] }),
      getAvailableStaticRuleCount: async () => 120000,
      setExtensionActionOptions: async () => {},
      MAX_NUMBER_OF_DYNAMIC_RULES: 30000,
    },
    storage: { sync: {}, session: {} },
  };
  const cCaps = chromePlatform.detectCapabilities(fakeChromeExt);
  assert.equal(cCaps.platform, 'chrome');
  assert.equal(cCaps.jsSiteBlocking, true);
  assert.equal(cCaps.dnrMatchTester, true);
  assert.equal(cCaps.maxDynamicRulesDefault, 30000);
  await chromePlatform.applyJsSiteBlocking(fakeChromeExt, ['ads.example']);
  assert.equal(jsSets.length, 2);
  assert.equal((await chromePlatform.testUrlMatchOutcome(fakeChromeExt, { url: 'https://a.test' })).supported, true);

  let firefoxWebRtcValue = null;
  const origBrowser = globalThis.browser;
  globalThis.browser = {
    privacy: {
      network: {
        webRTCIPHandlingPolicy: {
          set: async (arg) => { firefoxWebRtcValue = arg.value; },
          clear: async () => { firefoxWebRtcValue = 'cleared'; },
        },
      },
    },
  };
  try {
    const fakeFirefoxExt = {
      privacy: globalThis.browser.privacy,
      declarativeNetRequest: { MAX_NUMBER_OF_DYNAMIC_RULES: 5000 },
      storage: { sync: {}, session: {} },
    };
    const fCaps = firefoxPlatform.detectCapabilities(fakeFirefoxExt);
    assert.equal(fCaps.platform, 'firefox');
    assert.equal(fCaps.jsSiteBlocking, false);
    assert.equal(fCaps.dnrDebugFeedback, false);
    assert.equal(fCaps.dnrMatchTester, false);
    assert.equal(fCaps.maxDynamicRulesDefault, 5000);
    await firefoxPlatform.applyWebRtcPolicy(fakeFirefoxExt, true);
    assert.equal(firefoxWebRtcValue, 'disable_non_proxied_udp');
    assert.equal((await firefoxPlatform.applyJsSiteBlocking(fakeFirefoxExt, ['a.com'])).supported, false);
    assert.equal((await firefoxPlatform.testUrlMatchOutcome(fakeFirefoxExt, {})).supported, false);
    assert.equal((await firefoxPlatform.syncExtensionActionOptions(fakeFirefoxExt, true)).supported, false);

    // Firefox webRequest read-only DNR telemetry & syncTabBadge
    let onRedirectCb = null;
    let onErrorCb = null;
    const badgeCalls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => ({
      ok: String(url).endsWith('rulesets/ads.json'),
      json: async () => ([
        {
          id: 42,
          priority: 1,
          action: { type: 'block' },
          condition: { urlFilter: '||imasdk.googleapis.com^', domainType: 'thirdParty' },
        },
      ]),
    });
    try {
      const telemetryExt = {
        runtime: { getURL: (rel) => `moz-extension://shadow-test/${rel || ''}` },
        webRequest: {
          onBeforeRedirect: { addListener: (fn) => { onRedirectCb = fn; } },
          onErrorOccurred: { addListener: (fn) => { onErrorCb = fn; } },
        },
        storage: {
          local: { get: async () => ({ shadowBlockerSettings: { enabledGlobal: true, enabledRulesets: { ads: true } } }) },
          onChanged: { addListener: () => {} },
        },
        action: {
          setBadgeText: async (arg) => badgeCalls.push(['text', arg]),
          setBadgeBackgroundColor: async (arg) => badgeCalls.push(['color', arg]),
        },
      };
      assert.equal(firefoxPlatform.detectCapabilities(telemetryExt).dnrDebugFeedback, true);
      const events = [];
      assert.equal(firefoxPlatform.registerDnrDebugListener(telemetryExt, (ev) => events.push(ev)), true);
      onRedirectCb({
        url: 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js',
        redirectUrl: 'moz-extension://shadow-test/resources/googlesyndication_adsbygoogle.js',
        tabId: 7,
        type: 'script',
        originUrl: 'https://news.example/',
      });
      await onErrorCb({
        error: 'NS_ERROR_ABORT',
        url: 'https://imasdk.googleapis.com/js/sdkloader/ima3.js',
        tabId: 7,
        type: 'script',
        originUrl: 'https://video.example/',
      });
      await onErrorCb({
        error: 'NS_ERROR_UNKNOWN_HOST',
        url: 'https://imasdk.googleapis.com/js/sdkloader/ima3.js',
        tabId: 7,
        type: 'script',
        originUrl: 'https://video.example/',
      });
      assert.equal(events.length, 2);
      assert.equal(events[0].rule.rulesetId, 'redirects');
      assert.equal(events[1].rule.rulesetId, 'ads');
      assert.equal(events[1].rule.ruleId, 42);

      await firefoxPlatform.syncTabBadge(telemetryExt, 7, 3, {
        enabledGlobal: true,
        features: { showBadgeCount: true },
      });
      await firefoxPlatform.syncTabBadge(telemetryExt, 7, 3, {
        enabledGlobal: false,
        features: { showBadgeCount: true },
      });
      assert.deepEqual(badgeCalls, [
        ['text', { text: '3', tabId: 7 }],
        ['color', { color: '#4f46e5', tabId: 7 }],
        ['text', { text: 'OFF', tabId: 7 }],
        ['color', { color: '#64748b', tabId: 7 }],
      ]);
    } finally {
      globalThis.fetch = origFetch;
    }
  } finally {
    globalThis.browser = origBrowser;
  }

  // 3. Dynamic rule quota cap preserves high-priority allowlists over low-priority rules (Firefox 5k cap)
  const mixedRules = [
    { id: 20001, priority: 500000, action: { type: 'block' }, condition: { urlFilter: '||low.example^' } },
    { id: 100, priority: 10000000, action: { type: 'allow' }, condition: { requestDomains: ['safe.example'] } },
    { id: 10001, priority: 3000000, action: { type: 'block' }, condition: { urlFilter: '||mid.example^' } },
  ];
  const capped = dynamicRules.capDynamicRules(mixedRules, 2);
  assert.equal(capped.length, 2);
  assert.equal(capped[0].id, 100);
  assert.equal(capped[1].id, 10001);

  // 4. Firefox MV3 incompatible DNR resourceTypes (webtransport/webbundle) stripped without dropping rules
  const storageMod = await import('../src/background/storage.js');
  const ffDynamic = dynamicRules.buildDynamicRules(
    storageMod.sanitizeSettings({ allowlistedDomains: ['safe.example'] }),
    [],
    null,
    { unsupportedResourceTypes: firefoxPlatform.UNSUPPORTED_DNR_RESOURCE_TYPES },
  );
  const initAllowRule = ffDynamic.find((r) => r.id === storageMod.DYNAMIC_ID_BASE.ALLOWLIST_INITIATOR);
  assert.ok(initAllowRule);
  assert.equal(initAllowRule.condition.resourceTypes.includes('webtransport'), false);
  assert.equal(initAllowRule.condition.resourceTypes.includes('webbundle'), false);
  assert.equal(initAllowRule.condition.resourceTypes.includes('script'), true);

  // 5. Firefox 30k static limit & graceful per-ruleset quota fallback
  assert.equal(chromePlatform.MAX_STATIC_RULES_TOTAL, 330000);
  assert.equal(firefoxPlatform.MAX_STATIC_RULES_TOTAL, 30000);

  const origChrome = globalThis.chrome;
  const enabledCalls = [];
  globalThis.chrome = {
    runtime: {
      getManifest: () => ({
        declarative_net_request: {
          rule_resources: [
            { id: 'ads', enabled: true },
            { id: 'privacy', enabled: true },
            { id: 'security', enabled: true },
            { id: 'redirects', enabled: true },
          ],
        },
      }),
    },
    declarativeNetRequest: {
      updateEnabledRulesets: async ({ enableRulesetIds = [] }) => {
        if (enableRulesetIds.length > 1) {
          throw new Error('Quota exceeded');
        }
        if (enableRulesetIds[0] === 'security') {
          throw new Error('Security ruleset exceeds 30000 limit');
        }
        enabledCalls.push(...enableRulesetIds);
      },
    },
  };
  try {
    await dynamicRules.syncEnabledStaticRulesets(storageMod.DEFAULT_SETTINGS);
    assert.deepEqual(enabledCalls, ['redirects', 'ads', 'privacy']);
  } finally {
    globalThis.chrome = origChrome;
  }

  // 6. Compact 30k budget ranking prioritizes consensus/high-signal rules & security pairs blocks with redirects
  const {
    buildDomainConsensusMap,
    expandAndTrimSecurityRules,
    trimRulesForCompactBudget,
  } = await import('../build/compile-rules.mjs');
  const consensus = buildDomainConsensusMap([
    '||imasdk.googleapis.com^\n||single.example^',
    '||imasdk.googleapis.com^',
  ]);
  assert.equal(consensus.get('imasdk.googleapis.com'), 2);
  assert.equal(consensus.get('single.example'), 1);

  const ranked = trimRulesForCompactBudget(
    [
      {
        id: 1,
        priority: 1,
        action: { type: 'block' },
        condition: { urlFilter: '||obscure-very-long-subpath.example/banner/foo/bar/baz/123.js', initiatorDomains: ['onlyone.example'] },
      },
      {
        id: 2,
        priority: 1,
        action: { type: 'block' },
        condition: { urlFilter: '||single.example^' },
      },
      {
        id: 3,
        priority: 1,
        action: { type: 'block' },
        condition: { urlFilter: '||imasdk.googleapis.com^', domainType: 'thirdParty' },
      },
    ],
    1,
    [],
    consensus,
  );
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].condition.urlFilter, '||imasdk.googleapis.com^');

  const compactSecurity = expandAndTrimSecurityRules(
    [
      { id: 1, priority: 1, action: { type: 'block' }, condition: { urlFilter: '||malware1.test^' } },
      { id: 2, priority: 500000, action: { type: 'redirect', redirect: { extensionPath: '/src/blocked/blocked.html' } }, condition: { urlFilter: '||malware1.test^', resourceTypes: ['main_frame'] } },
      { id: 3, priority: 1, action: { type: 'block' }, condition: { urlFilter: '||malware2.test^' } },
      { id: 4, priority: 500000, action: { type: 'redirect', redirect: { extensionPath: '/src/blocked/blocked.html' } }, condition: { urlFilter: '||malware2.test^', resourceTypes: ['main_frame'] } },
    ],
    2,
    consensus,
  );
  assert.equal(compactSecurity.length, 2);
  assert.equal(compactSecurity.some((r) => r.action?.type === 'block'), true);
  assert.equal(compactSecurity.some((r) => r.action?.type === 'redirect'), true);
});
