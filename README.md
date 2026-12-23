# Shadow Blocker

A fast, privacy-first **Manifest V3** ad, tracker, cookie-banner, and YouTube ad blocker for **Google Chrome** and **Mozilla Firefox**.

Shadow Blocker runs natively on `declarativeNetRequest` with pre-compiled open-source filter lists, zero Acceptable Ads whitelisting, local no-op redirect stubs, domain-aware cosmetic hiding with `#@#` exception support, a stealth YouTube player/feed blocker, live blocking telemetry, and an interactive Shadow-DOM Element Zapper & Picker.

---

## Core Architecture & Logic

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                   Browser Extension Stack (Chrome & Firefox)               │
│                                                                            │
│  1. Network Layer (C++ declarativeNetRequest)                              │
│     • Priority 10,000,000 : Dynamic allowlists & session security bypass   │
│     • Priority 4.5–4.6M   : 3rd-party Host Matrix overrides (site -> 3p)   │
│     • Priority  4,000,000 : Per-site strict modes (3p script/frame/fonts)  │
│     • Priority  3,000,000 : Dynamic custom rules ($badfilter, /regex/, $csp)│
│     • Priority  2,000,000 : Curated local SDK & YouTube stealth redirects  │
│     • Priority  1,500,000 : URL tracking-parameter queryTransform stripper │
│     • Priority  1,400,000 : DNR modifyHeaders tracking, Referer & 3p ETag  │
│     • Priority    600,000 : Live uAssets quick-fixes network hotfixes      │
│     • Priority    500,000 : Security main_frame warning & subscriptions    │
│     • Priority  1–1.001M  : Static compiled lists (full ~239k or --compact)│
│                                                                            │
│  2. Page & Browser Policy Layer (document_start / contentSettings / privacy)│
│     • chrome.scripting    : cosmetic-ads.css, annoyances, scriptlets-bundle│
│     • cosmetic.js         : Domain selectors, #@# exclusions, :style() CSS │
│     • link-unwrapper.js   : Strips <a ping> & bounce-redirect click URLs   │
│     • procedural.js       : :has-text / :upward / :remove / :remove-attr() │
│     • popup-guard.js      : Unsolicited window.open() & popunder shield    │
│     • distraction-guard.js: Auto-denies notification nags & promo overlays │
│     • youtube-main.js     : MAIN-world stealth proxy, 17s boost & SSAP fix │
│     • youtube-dom.js      : Sponsored badge hide, buffered skip/seek guard │
│                                                                            │
│  3. Control, Host Matrix, Picker & DevTools Layer                          │
│     • service-worker.js   : Settings sync, commands, alarms, telemetry APIs│
│     • zapper.js / picker.js: 1-click Element Zapper & permanent Picker     │
│     • devtools/panel.html : DevTools F12 live tracker & cosmetic audit     │
│     • popup / options     : 3p Host Matrix, site modes, sync, 5-tab panel  │
└────────────────────────────────────────────────────────────────────────────┘
```

---

## Implemented Features & Internal Logic

### 1. Filter Compilation & Validation (`build/fetch-lists.mjs`, `build/compile-rules.mjs`)
- **Upstream List Fetching (`fetch-lists.mjs`):** Downloads raw filter lists into `.cache/lists/` with timeout guards and `--offline` cached fallback.
- **DNR Compilation (`compile-rules.mjs`):** Uses `@adguard/dnr-converter` (`FilterConverter`) with `resourcesPath: '/resources'` to translate *EasyList*, *Peter Lowe*, *uAssets Quick Fixes*, *uAssets Filters*, *AdGuard Mobile Ads*, *EasyPrivacy*, *uAssets Privacy*, *AdGuard Tracking Protection*, *HaGeZi Multi Light*, *EasyList Cookie*, *Fanboy Notifications*, *AdGuard Cookie Notices*, *AdGuard Social Media*, *URLHaus Malware*, *Phishing Filter*, and *NoCoin* into Chrome MV3 JSON rulesets (`ads`: `1+`, `privacy`: `100,001+`, `annoyances`: `200,001+`, `redirects`: `300,001+`, `security`: `400,001+`) within Chrome's `1,000` regex-rule cap. Supports `--compact` (`npm run build-compact`) with `buildDomainConsensusMap()` + `scoreRuleForCompactBudget()` ranking and `expandAndTrimSecurityRules()` to pack high-signal rules under the `30,000` guaranteed static floor.
- **Cosmetic, Procedural & Scriptlet Compilation (`extractCosmeticRules`, `extractProceduralRules`, `extractAndBundleScriptlets`):**
  - Parses standard CSS rules (`>`, `:has(...)`) with `@adguard/agtree` (`CosmeticRuleParser`), splitting `#@#` domain-contested generic rules into `conditionalGeneric`.
  - Uses shared [procedural-parser.js](src/background/procedural-parser.js) to parse `#?#` and extended cosmetic rules (`:has-text()`, `:-abp-contains()`, `:has(...:has-text(...))`, `:upward()`, `:matches-css()`, `:style()`, `:remove-attr()`, `:remove()`) plus curated social/shopping Sponsored rules (`x.com`, `linkedin.com`, `reddit.com`, `facebook.com`, `amazon.com`) into `rulesets/procedural-rules.json`.
  - Converts `##+js(...)` and `#%#//scriptlet(...)` anti-adblock rules via `@adguard/scriptlets` (`convertScriptletToAdg` + `scriptlets.getScriptletFunction`) into a zero-`eval` static bundle (`rulesets/scriptlets-bundle.js`) supporting `#@#+js(...)` exclusions, registered in `MAIN` world via `chrome.scripting.registerContentScripts` when `scriptletsEnabled` is active.
- **Redirect Resource Sync (`syncRedirectResources`):** Copies required stub files from `@adguard/scriptlets/dist/redirect-files` into `resources/` and preserves custom local stubs (`youtube-ad-status.js`).

### 2. Dynamic Rules, Tracking Stripper, Subscriptions & Service Worker (`src/background/`)
- **Settings, Sync & Telemetry Storage (`storage.js`, `sync-store.js`, `lifetime-store.js`):** Normalizes URLs/domains (`normalizeDomain`), walks subdomains up to the apex (`getDomainHierarchy`, `isDomainInList`), merges hierarchical per-site policies (`getSitePolicy` including `blockJavascript`), validates `enabledGlobal`, `enabledRulesets`, `features` (including `stripEtagHeaders`, `blockWebRtcLeak`, `autoSyncQuickFixes`, `blockFloatingVideos`, `autoSyncChrome`), `allowlistedDomains`, `sitePolicies`, `hostMatrix`, `customNetworkRules`, `customCosmeticRules`, `shadowBlockerSubscriptions`, and `shadowBlockerStats`.
- **Shared Filter Modifier Parser, Live Quick Fixes & Regional Lists (`filter-utils.js`, `procedural-parser.js`, `quick-fixes.js`, `custom-list-compiler.js`, `regional-lists.js`):** Powers both runtime Adblock/hosts subscription compilation (`compileCustomFilterList`) and user-entered custom network rules (`parseCustomNetworkRule`) with `/regex/` filters and full ABP modifiers (`$script`, `$3p`/`$1p`, `$domain=`, `$document`, `$removeparam=`, `$csp=`, `$badfilter`, `$match-case`). `quick-fixes.js` refreshes `uAssets quick-fixes.txt` live without rebuilding `dist/`, feeding network hotfixes (`19000+`), procedural rules, and safe YouTube timer/JSON prune hints.
- **DNR Precedence, Host Matrix, Header Hardening & Tracking Stripper (`dynamic-rules.js`):**
  - `buildDynamicRules` registers a `redirect.transform.queryTransform.removeParams` rule (ID `1`, priority `1,500,000`) stripping `utm_*`, `fbclid`, `gclid`, `dclid`, `gbraid`, `wbraid`, `msclkid`, `mc_cid`, `mc_eid`, `igshid`, `yclid`, `_hsenc`, `_hsmi`, `mkt_tok` on `main_frame` navigations.
  - Registers `modifyHeaders` rules (priority `1,400,000`): ID `2` (`HEADER_TRACKING`), opt-in ID `3` (`stripThirdPartyReferer`), and opt-in ID `4` (`stripEtagHeaders`, stripping `ETag` & `If-None-Match` on third-party subrequests).
  - Assigns priority `10,000,000` (`allowAllRequests` + `allow`) for permanent and **session-only ("Pause Once")** allowlisted domains, `4,600,000` / `4,500,000` for **3rd-Party Host Matrix** rules (`hostMatrix`), `4,000,000` for per-site strict blocks (`block3pScripts`, `block3pFrames`, `blockRemoteFonts`), `3,000,000` for custom user rules (filtering out any rules cancelled by `$badfilter`), `600,000` for live quick fixes, and `500,000` for active subscriptions (disjoint IDs staying below Chrome's `30,000` dynamic rule cap).
  - `syncCosmeticContentScripts` dynamically registers `cosmetic-ads.css`, `cosmetic-annoyances.css`, and `scriptlets-bundle.js` at `document_start` with `excludeMatches` for permanent/session allowlisted and `noCosmetic` sites, excluding `*://*.youtube.com/*` / `*://youtube.com/*`.
- **Host Cosmetic Resolver (`cosmetic-resolver.js`):** Merges domain-specific selectors, custom `:style()` CSS rules (`styleRules`), custom/live quick-fix procedural rules (`:style`, `:remove-attr`, `:has-text`, etc.), `#@#` exceptions, per-site `noCosmetic`/`noPopups` flags, and YouTube quick-fix hints (`ytHints`).
- **Telemetry, Context Menus, Commands, ContentSettings, Privacy & DevTools RPC (`service-worker.js`):**
  - Controls icon badge counts, Chrome `contextMenus`, keyboard `commands` (`Alt+Z` Zapper, `Alt+X` Picker, `Alt+Shift+P` site pause), per-site JavaScript blocking via `chrome.contentSettings.javascript` (`blockJavascript`), WebRTC leak protection via `chrome.privacy.network.webRTCIPHandlingPolicy`, 24h `chrome.alarms` updates (`refreshEnabledSubscriptions` + `refreshQuickFixesNow`), Host Matrix RPCs (`SET_HOST_MATRIX_RULE`), DevTools audit (`GET_TAB_INSPECTOR_DATA`), and Chrome Sync (`SYNC_PUSH_CHROME`, `SYNC_PULL_CHROME`).

### 3. Cosmetic Injection, Procedural Filter, Security & Shield Guards (`src/content/`, `src/blocked/`)
- **Cosmetic Injector (`cosmetic.js`):** Queries `GET_COSMETIC_RULES` at `document_start`, mounts `<style>` hide rules and `:style()` declarations (`styleRules`), handles `APPLY_COSMETIC_SELECTOR`, dispatches `__shadowBlockerPageConfig`, injects distraction-control & floating-video CSS, and runs conservative scroll-lock recovery.
- **Bounce-Link & Click-Tracker Unwrapper (`link-unwrapper.js`):** Intercepts `pointerdown`, `click`, and `auxclick` at `document_start` to remove `<a ping>` and `data-saferedirecturl` attributes and unwrap click-tracking redirect wrappers on Google, Facebook, Instagram, Reddit, YouTube, Outlook SafeLinks, and Steam.
- **Procedural Cosmetic Engine (`procedural.js`):** Evaluates `:has-text`, `:has`, `:matches-css`, `:upward`, `:remove`, inline `:style()`, and `:remove-attr()` rules with a throttled `MutationObserver`.
- **Popup & Popunder Shield (`popup-guard.js`):** Runs in `MAIN` world at `document_start`, tracking trusted user gestures on real interactive links/buttons while blocking unsolicited `window.open()` popunders, full-screen click-hijack overlays, and popunder ad networks (returning a safe dummy window stub and logging hits).
- **Notification & Distraction Shield (`distraction-guard.js`):** Auto-denies `Notification.requestPermission()` prompts when `blockNotifications` is enabled (preserving sites already granted or allowlisted).
- **Malware/Phishing Interstitial (`src/blocked/blocked.html`, `blocked.js`):** Redirects dangerous `main_frame` navigations to a clear warning screen with **Go Back Safely**, temporary **Proceed Anyway (This Session)** via `chrome.declarativeNetRequest.updateSessionRules`, or permanent allowlisting.

### 4. YouTube Anti-Detection, Payload Pruning & Player Fallback
Because YouTube aggressively checks for adblock side effects (`net::ERR_BLOCKED_BY_CLIENT`, `google_ad_status`, `.adsbox`, `Function.prototype.toString`, and enforcement modals), YouTube handling spans three coordinated layers:

- **Layer A — Stealth DNR Redirects (`rulesets/redirects.json`, `resources/youtube-ad-status.js`):**
  - 16 YouTube-initiated redirect rules (21 total in `redirects.json`) at priority `2,000,000` (above `ads.json` and `privacy.json` block rules) return local `200 OK` stubs instead of `net::ERR_BLOCKED_BY_CLIENT` for:
    - `static.doubleclick.net/instream/ad_status.js` → `youtube-ad-status.js` (`window.google_ad_status = 1; window.yt_ad_status = 1;`)
    - `googleads.g.doubleclick.net/pagead/*`, `pagead2.googlesyndication.com/pagead/*`, `youtube.com/youtubei/v1/player/ad_break`, `youtube.com/get_midroll_info`, `youtube.com/pagead/`, `youtube.com/api/stats/ads`, `youtube.com/api/stats/qoe?...event=streamingstats`, `youtube.com/pcs/activeview`, and `youtube.com/ptracking` → `noopjson.json` / `noopjs.js` / `1x1-transparent.gif`.
- **Layer B — `MAIN`-World Stealth Engine (`src/content/youtube-main.js`):**
  - Statically declared in `manifest.common.json` (`"world": "MAIN"`, `run_at: "document_start"`, `all_frames: true`) to avoid async registration races after extension reloads; respects `Pause on youtube.com` and the Ads/Auto-Skip toggles via `__shadowBlockerYtConfig` events from `youtube-dom.js`.
  - Pre-sets `window.google_ad_status = 1` and `window.yt_ad_status = 1`.
  - Masks patched functions (`JSON.parse`, `window.fetch`, `window.setTimeout`, `Response.prototype.json/text`, `navigator.sendBeacon`) through a `Function.prototype.toString` `WeakMap` (`maskAsNative`) preserving `[native code]` output, `.name`, and `.length`.
  - Accelerates YouTube's 15–20s anti-adblock stall timers (`window.setTimeout` 17s `0.001x` boost) to prevent black/loading pre-roll delays.
  - Short-circuits `window.fetch` and `navigator.sendBeacon` locally with synthetic `200 OK` responses (`{}` / `window.google_ad_status=1;` / `true`) for YouTube ad-bait, midroll & telemetry URLs so no tracking leaves the browser and no network errors trigger detection.
  - Traps `window.ytInitialPlayerResponse`, `window.ytInitialData`, `window.ytplayer` (`bootstrapPlayerResponse`, `config.args.raw_player_response`, `config.args.player_response`), `JSON.parse`, `window.fetch`, `Response.prototype.json/text`, and `XMLHttpRequest.prototype.response/responseText` for `/youtubei/v1/(player|next|browse|search|get_watch|resolve_url|reel/reel_item_watch)` plus `/watch?`/`/playlist?` with a `prunedRoots` `WeakSet` fast-path to strip `adPlacements`, `playerAds`, `adSlots`, `adBreakHeartbeatParams`, `enforcementMessageViewModel`, `adBlockMessageRenderer`, and sponsored renderers.
  - Runs `tryRescueMainPlayer()` in `MAIN` world using `#movie_player`'s own API (`getStatsForNerds`, `getProgressState`, `seekTo`, `skipAd`, `finishAd`) to immediately jump out of `SSAP, AD` server-side ad breaks or stalled `ad-showing` slots.
- **Layer C — YouTube DOM & Player Fallback (`src/content/youtube-dom.js`):**
  - Injects CSS hiding `ytd-ad-slot-renderer`, `ad-badge-view-model`, `:has(...)` sponsored wrappers across feed/search/sidebar/Shorts, masthead/player overlays, and `ytd-enforcement-message-view-model`.
  - Watches `MutationObserver` (`childList`, `subtree`, `['class', 'style', 'hidden', 'disabled']`), capturing `<video>` media events (`loadedmetadata`, `durationchange`, `canplay`, `playing`, `timeupdate`), `yt-navigate-finish`, and a `150ms` active-ad loop:
    - Removes any `ytd-enforcement-message-view-model` dialog/backdrop and resumes paused video.
    - Hides cards containing `Sponsored` or `Ad` badge text.
    - If `.ad-showing` / `.ad-interrupting` / `.ytp-ad-player-overlay` is active: mutes audio, clicks visible Skip buttons (`.ytp-skip-ad-button`, `.ytp-ad-skip-button`, `.ytp-ad-skip-button-modern`, `.ytp-ad-skip-button-container button`, `[id^="skip-button:"] button`, `button[class*="skip-ad"]`, `button[aria-label^="Skip"]`, etc.) with synthetic pointer/mouse/click events, advances muted playback (`playbackRate = 16` fallback `8`/`4`) while seeking strictly within `video.seekable` (avoiding MSE stalls/blank spinners), and restores prior `muted` and `playbackRate` once done.

### 5. Interactive Element Zapper, Picker & Chrome DevTools Live Tracker (`src/content/`, `src/devtools/`)
- **Element Zapper (`zapper.js`):** Temporary 1-click removal tool launched via **Zap** in the popup or right-click **Zap Element**—highlights hovered containers in a closed Shadow DOM overlay, supports mouse-wheel depth stepping, deletes elements on click (unlocking stuck `overflow: hidden`), and includes an **Undo** stack without saving permanent rules.
- **Element Picker (`picker.js`):** Permanent rule builder launched via **Pick** in the popup, **Block Element** context menu, or the DevTools panel—supports mouse-wheel/button depth stepping, stable CSS selector generation, live **Preview**, and per-domain persistence.
- **Chrome DevTools Live Tracker Panel (`src/devtools/`):** Adds a dedicated **Shadow Blocker** tab in Chrome DevTools (`F12`) connected to `service-worker.js` via `chrome.runtime.connect({ name: 'shadow-logger' })`—combines real-time network/popup streaming (Current Tab or All Chrome Tabs, Pause/Resume stream, Clear log), live DOM cosmetic-rule match audits (`querySelectorAll` hit counts), Element Picker launch, and 1-click **Block (`||host^`) / Allow (`@@||host^`) / Delete CSS** controls.

### 6. Popup, Upgraded Settings Dashboard & Packaging (`src/popup/`, `src/options/`, `build/pack-dist.mjs`, `build/generate-icons.mjs`)
- **Popup (`src/popup/`):** Global toggle, permanent **Pause on site** + temporary session **Pause once**, **Site Mode Switches** (`No Cosmetic`, `Allow Popups`, `Block 3p Scripts`, `Block 3p Frames`, `Block Fonts`), pending rule-change banner (`[hidden]`-safe) with 1-click **Reload tab**, live **This tab** + `localStorage`-cached **Lifetime** counters, Ads/Privacy/Annoyances/Security switches, **Zap** & **Pick** launchers, collapsible **Developer Match Log** (with link to the **Live Logger** tab), and **Dashboard & Settings** button.
- **Settings & Analytics Dashboard (`src/options/`):** Sidebar-navigated 5-tab UI (**Overview & Shields**, **Filter Lists**, **Allowlist & Rules**, **Live Logger**, **Diagnostics & Backup**)—featuring live `localStorage`-synced KPI counters (Lifetime, Today, 7-Day) with `3s` auto-refresh, a **14-Day Blocking Activity** bar chart (`dd/mm` axis labels and `dd/mm/yy` tooltips), layer & top-domain analytics, a dedicated **Live Logger** page showing the latest 20 blocked requests/popups with search, Clear, and a **Show Full (DevTools F12) ↗** link, feature shield toggles, external filter-list subscriptions with 24h auto-update schedule status, quick presets, regional language lists with browser-locale detection, allowlist & cosmetic search filters, per-site mode override manager, live custom network rule syntax validation with full ABP modifiers, manual cosmetic rule creation, MV3 static/dynamic quota bars, `testMatchOutcome()` URL tester, chunked Chrome Account Sync (`chrome.storage.sync`), JSON backup export/import, and two-step settings reset.
- **Asset Tooling:** `generate-icons.mjs` creates crisp 16/32/48/128 px PNG icons using pure Node `zlib` without image dependencies; `pack-dist.mjs` outputs a minimal `dist/` bundle excluding `node_modules`, `.cache`, `build`, `tests`, and dotfiles.

---

## Compiled Ruleset Breakdown (`rulesets/meta.json`)

| Ruleset | Compiled Rules | Regex Rules | Source Lists |
| :--- | ---: | ---: | :--- |
| `ads` | 62,886 | 0 | EasyList + Peter Lowe + uAssets Quick Fixes + uAssets Filters + AdGuard Mobile Ads |
| `privacy` | 98,000 | 0 | EasyPrivacy + uAssets Privacy + AdGuard Tracking Protection + HaGeZi Multi Light |
| `annoyances` | 4,536 | 0 | EasyList Cookie (Fanboy Cookie Monster) + Fanboy Notifications + AdGuard Cookie Notices + AdGuard Social Media |
| `security` | 73,395 | 0 | URLHaus Malware + Phishing Filter + NoCoin (+ `main_frame` warning redirects) |
| `redirects` | 21 | 0 | Curated SDK & YouTube anti-detection redirects (`ad_status.js`, `ad_break`, `get_midroll_info`, `pagead`, `qoe`, `adsbygoogle`, `gpt`, `ima3`, `analytics`) |
| **Total** | **238,838** | **0** | All within Chrome's 330k static pool & 1k regex cap (`29,897` in `--compact` / Firefox) |

- **Cosmetic Index:** `13,397` generic ad selectors, `16,232` generic annoyance selectors, `343` conditional ad selectors, `826` conditional annoyance selectors, and `48,563` domain entries.
- **Procedural Index:** `1,528` parsed procedural rules across `1,480` domains in `rulesets/procedural-rules.json`.
- **Scriptlet Bundle:** `14,974` compiled scriptlet calls (`91` unique `@adguard/scriptlets` functions across `9,162` domains) in `rulesets/scriptlets-bundle.js`.
- **Redirect Stubs:** `30` files synced in `resources/` (AdGuard `@adguard/scriptlets` stubs + `youtube-ad-status.js`).

---

## Project Structure

```text
shadow_blocker/                     # ROOT (Shared core, rulesets, UI, tests & build pipeline)
├── manifest.common.json            # Canonical shared MV3 definitions (commands, rulesets, YT/content scripts)
├── package.json                    # Multi-target build, list-update, release, and test scripts
├── chrome/
│   ├── manifest.json               # Chrome overlay (service_worker, contentSettings, dev/CWS permissions)
│   └── platform.js                 # Chrome runtime adapter (contentSettings, DNR match log, URL tester, 30k dynamic cap)
├── firefox/
│   ├── manifest.json               # Firefox MV3 overlay (gecko ID, background.scripts, webRequest, data_collection_permissions)
│   └── platform.js                 # Firefox runtime adapter (read-only webRequest DNR counters, syncTabBadge, WebRTC bridge, 5k dynamic cap)
├── build/
│   ├── sources.json                # Upstream filter list URLs and rule budgets
│   ├── manifest-builder.mjs        # Merges manifest.common.json + chrome/ or firefox/ (+ chrome-cws)
│   ├── fetch-lists.mjs             # Downloads raw .txt lists into .cache/lists/
│   ├── compile-rules.mjs           # Converts lists to DNR JSON + cosmetic CSS/JSON
│   ├── pack-dist.mjs               # Emits clean dist/chrome, dist/chrome-cws & dist/firefox targets
│   ├── package-release.mjs         # Builds Chrome Dev, Chrome CWS & Firefox .zip bundles + SHA256SUMS.txt
│   └── generate-icons.mjs          # Pure-Node PNG shield icon generator
├── icons/                          # Extension icons (16, 32, 48, 128 px)
├── resources/                      # Local no-op JS/CSS/JSON/image & YT ad_status stubs
├── rulesets/                       # Pre-compiled DNR rulesets, CSS, and meta.json
├── src/
│   ├── platform/                   # Browser abstraction layer (replaced per target in dist/<browser>/)
│   ├── background/
│   │   ├── storage.js              # Settings, subscriptions & daily/lifetime stats
│   │   ├── sync-store.js           # Chunked storage.sync backup helpers
│   │   ├── regional-lists.js       # Regional language presets & locale matcher
│   │   ├── filter-utils.js         # Shared ABP modifier parser ($script, $csp, $badfilter)
│   │   ├── procedural-parser.js    # Shared :has-text / :style() / :remove-attr() parser
│   │   ├── quick-fixes.js          # Live uAssets quick-fixes network/YT parser
│   │   ├── lifetime-store.js       # window.localStorage mirror for UI instant hydration
│   │   ├── custom-list-compiler.js # Runtime Adblock/hosts parser for custom lists
│   │   ├── dynamic-rules.js        # DNR syncing, Host Matrix, /regex/, $badfilter, ETag, quota cap
│   │   ├── cosmetic-resolver.js    # Per-host cosmetic, :style(), quick-fix & YT resolver
│   │   └── service-worker.js       # Commands, contextMenus, alarms, WebRTC/JS & DevTools RPC
│   ├── blocked/                    # Malware/phishing warning interstitial & bypass UI
│   ├── content/                    # Shared content scripts (cosmetic, procedural, YT stealth, zapper, picker)
│   ├── devtools/                   # DevTools (F12) live tracker & cosmetic audit panel
│   ├── popup/                      # Capability-aware extension action popup UI
│   └── options/                    # Capability-aware settings, custom rules, quotas & URL tester
├── tests/
│   └── shadow-blocker.test.mjs     # 12 Node/VM suites (rulesets, Chrome/Firefox manifests & adapters, YT stealth)
└── dist/
    ├── chrome/                     # Clean Chrome Developer Mode build (Load unpacked)
    ├── chrome-cws/                 # Chrome Web Store build (npm run build-cws)
    └── firefox/                    # Firefox MV3 build (Load Temporary Add-on / AMO .zip)
```

---

## Quick Start (Chrome & Firefox)

### Prerequisites
- **Node.js** `>= 22` (tested on `v26.15.0`)
- **Google Chrome** and/or **Mozilla Firefox** (`>= 140` desktop, `>= 142` Android)

### 1. Install Dependencies & Build Both Browser Targets

```bash
npm install
npm run build-dist
```

*(Optional — fetch fresh upstream lists and recompile all rulesets + `dist/`:)*

```bash
npm run update-rules
```

### 2. Load in Chrome

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** in the top-right corner.
3. Click **Load unpacked** and select **`dist/chrome/`** inside this repository.
4. Pin **Shadow Blocker** to your toolbar.

### 3. Load in Firefox

1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Click **Load Temporary Add-on...** and select **`dist/firefox/manifest.json`**.

> **Tip:** Always load **`dist/chrome/`** or **`dist/firefox/`** instead of the repository root so neither browser scans `node_modules/`, `.cache/`, or build tooling. After editing `src/`, run `npm run build-dist` and reload the extension.

---

## Available npm Scripts & Testing

| Command | Description |
| :--- | :--- |
| `npm run fetch-lists` | Downloads latest filter lists defined in `build/sources.json` into `.cache/lists/` (supports `-- --offline`). |
| `npm run build-rules` | Compiles cached lists into `rulesets/*.json`, cosmetic CSS/domain maps, and syncs `resources/`. |
| `npm run build-dist` | Builds unpacked Chrome (`dist/chrome/`) and Firefox (`dist/firefox/`) targets. |
| `npm run build-chrome` | Builds Chrome Developer Mode target at `dist/chrome/`. |
| `npm run build-cws` | Builds Chrome Web Store target (without `declarativeNetRequestFeedback`) at `dist/chrome-cws/`. |
| `npm run build-firefox` | Builds Firefox MV3 target at `dist/firefox/`. |
| `npm run build-compact` | Compiles `< 30k` guaranteed-static rules (`--compact`) and packs `dist/chrome/` + `dist/firefox/`. |
| `npm run package-release` | Creates Chrome Dev, Chrome CWS & Firefox (`<= 30k`) `.zip` bundles + `SHA256SUMS.txt` inside `release/`. |
| `npm run update-rules` | Runs `fetch-lists`, `build-rules`, and `build-dist` in sequence. |
| `npm test` | Runs all 12 unit & integration suites via Node's built-in test runner (`node --test`). |

### What `tests/shadow-blocker.test.mjs` Verifies
1. `manifest.common.json`, target manifests, and all static rulesets pass MV3 structural validation, regex/total quotas, stub file existence, and priority hierarchy checks.
2. `extractCosmeticRules` handles `#@#` exceptions, domain exclusions (`~domain`), `>` child combinators, and skips scriptlets/extended syntax.
3. Compiled `youtube.com` cosmetic rules include ad-slot selectors, and `youtube-main.js` (executed in a `node:vm` sandbox) sets `google_ad_status`, masks `toString()`, short-circuits `fetch`/`sendBeacon` bait calls, and prunes `ytInitialPlayerResponse`, `ytplayer`, `JSON.parse`, `Response.prototype.json`, `enforcementMessageViewModel`, and sponsored feed items.
4. Domain normalization, subdomain hierarchy, and allowlist matching behave accurately.
5. `parseCustomNetworkRule` and `buildDynamicRules` enforce allowlist (`10,000,000`), user-block (`3,000,000`), header hardening (`1,400,000`), global pause clearing, and `excludeMatches` patterns.
6. `resolveCosmeticSelectorsForHost` applies hierarchy inheritance, `#@#` overrides, allowlist deactivation, and custom cosmetic rule precedence.
7. Batch 1 procedural rules (`:has-text`, `:upward`, `:remove`), security interstitial redirects, `popup-guard.js`, and `distraction-guard.js` operate cleanly in sandboxed environments.
8. Batch 2 scriptlet bundling (`+js`) compiles domain/generic scriptlets, executes in `MAIN`-world VM context, and honors `#@#+js` exceptions.
9. Batch 3 per-site policies (`getSitePolicy`, `noCosmetic`, `noPopups`, `block3pScripts`, `block3pFrames`, `blockRemoteFonts`), DNR `modifyHeaders` hardening, and `link-unwrapper.js` bounce-URL / `<a ping>` stripping behave cleanly.
10. Batch 4 full ABP custom rule modifiers (`$script`, `$3p`, `$domain=`, `$removeparam=`, `$csp=`, `$document`), Chrome Sync UTF-8 chunking roundtrip, regional language presets (`recommendRegionalPreset`), floating video shield flag, HTML nesting balance, and manifest checks pass cleanly.
11. Batch 5 permissions (`contentSettings`, `privacy`), `commands` hotkeys, WebRTC/ETag stealth, Host Matrix priority & rules, `/regex/` RE2 safety, `$badfilter` suppression, `:style()` & `:remove-attr()` execution in VM, `--compact` `<30k` trimmer, and `quick-fixes.js` parser pass cleanly.
12. Cross-browser architecture (`manifest.common.json`, `chrome/manifest.json`, `firefox/manifest.json`, `chrome/platform.js`, `firefox/platform.js`, and Firefox `5,000`-rule `capDynamicRules` trimming) passes cleanly.

---

## Keyboard Shortcuts (`chrome://extensions/shortcuts` / `about:addons`)

| Default Shortcut | Action |
| :--- | :--- |
| `Alt + Z` | Launch 1-Click Element Zapper |
| `Alt + X` | Launch Permanent Element Picker |
| `Alt + Shift + P` | Pause / Resume Blocking on Current Site |

---

## Chrome Web Store & Firefox AMO Notes

- **Chrome Web Store (`npm run build-cws`):** Automatically strips `"declarativeNetRequestFeedback"` from `dist/chrome-cws/manifest.json` while keeping `contentSettings` and `privacy`. Use `npm run package-release` for a compact `< 30k` CWS submission zip (`shadow-blocker-v<version>-chrome-cws.zip`).
- **Mozilla Firefox (`npm run build-firefox`):** Emits `dist/firefox/` with `browser_specific_settings.gecko`, `background.scripts` (`type: "module"`), `firefox/platform.js` (`5,000` dynamic rule quota safety, multi-list consensus-ranked `29,897 <= 30,000` compact static budget matching Gecko's `GUARANTEED_MINIMUM_STATIC_RULES`, read-only `webRequest` DNR telemetry + `syncTabBadge()` for live Firefox tab counters/toolbar badges/Dashboard stats without `webRequestBlocking`, WebRTC privacy support, and graceful fallbacks for Chrome-only `contentSettings` / `testMatchOutcome`).

> **Note on Firefox YouTube Autoplay:** Firefox enables **Block Audio Autoplay** by default on fresh sites, which pauses the very first unmuted YouTube video in a tab until you click Play or set **Autoplay → Allow Audio and Video** for `youtube.com` in Firefox's address bar permissions.

---

## Future Improvements

- **Automated Browser E2E Verification:** Add Playwright/Puppeteer tests launching Chromium (`--load-extension=./dist/chrome`) and Firefox to verify live network blocking, YouTube playback, Element Picker persistence, Host Matrix rules, and popup/settings toggles automatically.

---

## License & Community

- **License:** [MIT License](LICENSE) (original extension source code).
- **Privacy Policy:** See [PRIVACY.md](PRIVACY.md).
- **Third-Party Filter Lists & Tools:** See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for upstream filter list credits and licensing notes.
- **Release History:** See [CHANGELOG.md](CHANGELOG.md).
- **Contributing & Security:** See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).
