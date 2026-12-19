# Shadow Blocker

A fast, privacy-first **Chrome Manifest V3** ad, tracker, cookie-banner, and YouTube ad blocker built for local development and power users in **Developer Mode**.

Shadow Blocker runs natively on Chrome's `declarativeNetRequest` engine with pre-compiled open-source filter lists, zero Acceptable Ads whitelisting, local no-op redirect stubs, domain-aware cosmetic hiding with `#@#` exception support, a stealth YouTube player/feed blocker, and an interactive Shadow-DOM Element Picker.

---

## Core Architecture & Logic

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                           Chrome Browser Stack                             │
│                                                                            │
│  1. Network Layer (C++ declarativeNetRequest)                              │
│     • Priority 10,000,000 : Dynamic allowlists (Pause on site)             │
│     • Priority  3,000,000 : Dynamic user custom block rules                │
│     • Priority  2,000,000 : Curated local SDK & YouTube stealth redirects  │
│     • Priority  1–1.001M  : Static compiled lists (ads / privacy / cookie) │
│                                                                            │
│  2. Page Injection Layer (document_start)                                  │
│     • chrome.scripting    : cosmetic-ads.css & cosmetic-annoyances.css     │
│     • cosmetic.js         : Domain selectors, #@# exclusions, scroll fix   │
│     • youtube-main.js     : MAIN-world stealth proxy & JSON ad pruning     │
│     • youtube-dom.js      : Sponsored badge hide, skip/seek, enforcement   │
│                                                                            │
│  3. Control, Picker & Telemetry Layer                                      │
│     • service-worker.js   : Settings sync, native badges, onRuleMatchedLog │
│     • picker.js           : On-demand closed Shadow DOM element picker     │
│     • popup / options     : Live dev log, custom rules, testMatchOutcome() │
└────────────────────────────────────────────────────────────────────────────┘
```

---

## Implemented Features & Internal Logic

### 1. Filter Compilation & Validation (`build/fetch-lists.mjs`, `build/compile-rules.mjs`)
- **Upstream List Fetching (`fetch-lists.mjs`):** Downloads raw filter lists into `.cache/lists/` with timeout guards and `--offline` cached fallback.
- **DNR Compilation (`compile-rules.mjs`):** Uses `@adguard/dnr-converter` (`FilterConverter`) with `resourcesPath: '/resources'` to translate *EasyList*, *Peter Lowe*, *EasyPrivacy*, *EasyList Cookie*, and *Fanboy Notifications* into Chrome MV3 JSON rulesets while enforcing non-overlapping ID ranges (`ads`: `1+`, `privacy`: `100,001+`, `annoyances`: `200,001+`, `redirects`: `300,001+`) and Chrome's `1,000` regex-rule cap.
- **Cosmetic Extraction & `#@#` Safety (`extractCosmeticRules`, `isStandardCssSelector`):**
  - Parses cosmetic rules with `@adguard/agtree` (`CosmeticRuleParser`), supporting standard CSS including `>` child combinators and `:has(...)` while skipping scriptlets (`##+js(...)`) and extended procedural syntax (`#?#`, `#%#`, `#$#`).
  - Splits generic rules that have site-specific `#@#` exceptions (`conditionalGeneric`) out of universal CSS files (`cosmetic-ads.css`, `cosmetic-annoyances.css`) into `cosmetic-domains.json` so exempted domains are never broken.
  - Emits each selector as a standalone CSS rule (`sel{display:none!important}`) so one browser quirk cannot invalidate neighboring selectors.
- **Redirect Resource Sync (`syncRedirectResources`):** Copies required stub files from `@adguard/scriptlets/dist/redirect-files` into `resources/` and preserves custom local stubs (`youtube-ad-status.js`).

### 2. Dynamic Rules, Allowlisting & Service Worker (`src/background/`)
- **Settings & Domain Hierarchy (`storage.js`):** Normalizes URLs/domains (`normalizeDomain`), walks subdomains up to the apex (`getDomainHierarchy`, `isDomainInList`), and validates `enabledGlobal`, `enabledRulesets`, `allowlistedDomains`, `customNetworkRules`, and `customCosmeticRules` in `chrome.storage.local`.
- **DNR Precedence & Custom Rules (`dynamic-rules.js`):**
  - `parseCustomNetworkRule` supports plain domains (`ads.example.com`), ABP syntax (`||ads.example.com^`), allow rules (`@@||safe.example^`), and URL filter patterns.
  - `buildDynamicRules` assigns priority `10,000,000` (`allowAllRequests` on `main_frame`/`sub_frame` + `allow` on `initiatorDomains`) for paused domains—higher than all static `$important` rules—and priority `3,000,000` for custom user block rules.
  - `syncCosmeticContentScripts` dynamically registers `cosmetic-ads.css` and `cosmetic-annoyances.css` at `document_start` with `excludeMatches` for allowlisted sites, and explicitly excludes `*://*.youtube.com/*` / `*://youtube.com/*` from `cosmetic-ads.css` so YouTube's `.adsbox` DOM bait checks do not detect generic adblock stylesheets.
- **Host Cosmetic Resolver (`cosmetic-resolver.js`):** Merges domain-specific selectors across the domain hierarchy, evaluates `conditionalGeneric` exclusions, strips `#@#` exceptions, and applies user-created custom cosmetic rules on top.
- **Telemetry & Badges (`service-worker.js`):**
  - Enables native per-tab blocked counts on the extension icon via `setExtensionActionOptions({ displayActionCountAsBadgeText: true })`.
  - Records matched rules per tab via `chrome.declarativeNetRequest.onRuleMatchedDebug` into a 120-entry per-tab ring buffer (cleaned on tab removal/navigation) and exposes `getMatchedRules()` and `testMatchOutcome()` over runtime messaging.

### 3. Cosmetic Injection & Scroll-Lock Recovery (`src/content/cosmetic.js`)
- Queries `GET_COSMETIC_RULES` at `document_start` on `http:`/`https:` pages and mounts `<style id="shadow-blocker-cosmetic-domain">` as soon as `document.head` or `document.documentElement` is available.
- Listens for `APPLY_COSMETIC_SELECTOR` messages so rules saved from the Element Picker take effect live without reloading.
- Runs a conservative `unlockScrollIfHiddenCookieWall()` check when Annoyances are enabled: only restores `overflow: auto` on `html`/`body` if a known cookie CMP container (`#onetrust-consent-sdk`, `#CybotCookiebotDialog`, `.qc-cmp2-container`, `.fc-consent-root`, `#didomi-host`, `.truste_overlay`) is hidden (`display: none`) and no visible `[role="dialog"][aria-modal="true"]` modal is open.

### 4. YouTube Anti-Detection, Payload Pruning & Player Fallback
Because YouTube aggressively checks for adblock side effects (`net::ERR_BLOCKED_BY_CLIENT`, `google_ad_status`, `.adsbox`, `Function.prototype.toString`, and enforcement modals), YouTube handling spans three coordinated layers:

- **Layer A — Stealth DNR Redirects (`rulesets/redirects.json`, `resources/youtube-ad-status.js`):**
  - 9 YouTube-initiated redirect rules at priority `2,000,000` (above `ads.json` and `privacy.json` block rules) return local `200 OK` stubs instead of `net::ERR_BLOCKED_BY_CLIENT` for:
    - `static.doubleclick.net/instream/ad_status.js` → `youtube-ad-status.js` (`window.google_ad_status = 1; window.yt_ad_status = 1;`)
    - `googleads.g.doubleclick.net/pagead/id`, `youtube.com/youtubei/v1/player/ad_break`, `youtube.com/pagead/`, `youtube.com/api/stats/ads`, `youtube.com/pcs/activeview`, and `youtube.com/ptracking` → `noopjson.json` / `noopjs.js` / `1x1-transparent.gif`.
- **Layer B — `MAIN`-World Stealth Engine (`src/content/youtube-main.js`):**
  - Statically declared in `manifest.json` (`"world": "MAIN"`, `run_at: "document_start"`, `all_frames: true`) to avoid async registration races after extension reloads; respects `Pause on youtube.com` and the Ads toggle via `__shadowBlockerYtConfig` events from `youtube-dom.js`.
  - Pre-sets `window.google_ad_status = 1` and `window.yt_ad_status = 1`.
  - Masks patched functions (`JSON.parse`, `window.fetch`, `Response.prototype.json/text`, `navigator.sendBeacon`) through a `Function.prototype.toString` `WeakMap` (`maskAsNative`) preserving `[native code]` output, `.name`, and `.length`.
  - Short-circuits `window.fetch` and `navigator.sendBeacon` locally with synthetic `200 OK` responses (`{}` / `window.google_ad_status=1;` / `true`) for YouTube ad-bait & telemetry URLs so no tracking leaves the browser and no network errors trigger detection.
  - Traps `window.ytInitialPlayerResponse`, `window.ytInitialData`, `window.ytplayer` (`bootstrapPlayerResponse`, `config.args.raw_player_response`, `config.args.player_response`), `JSON.parse`, `window.fetch`, `Response.prototype.json/text`, and `XMLHttpRequest.prototype.response/responseText` for `/youtubei/v1/(player|next|browse|search|get_watch)` with a `prunedRoots` `WeakSet` fast-path to strip `adPlacements`, `playerAds`, `adSlots`, `adBreakHeartbeatParams`, `enforcementMessageViewModel`, `adBlockMessageRenderer`, and sponsored renderers (`adSlotRenderer`, `inFeedAdLayoutRenderer`, `promotedSparkles*`, `searchPyvRenderer`, `bannerPromoRenderer`, `statementBannerRenderer`, etc.).
- **Layer C — YouTube DOM & Player Fallback (`src/content/youtube-dom.js`):**
  - Injects CSS hiding `ytd-ad-slot-renderer`, `ad-badge-view-model`, `:has(...)` sponsored wrappers across feed/search/sidebar/Shorts, masthead/player overlays, and `ytd-enforcement-message-view-model`.
  - Watches `MutationObserver` (`childList`, `subtree`, `['class', 'style', 'hidden', 'disabled']`), capturing `<video>` media events (`loadedmetadata`, `durationchange`, `canplay`, `playing`, `timeupdate`), `yt-navigate-finish`, and a `150ms` active-ad loop:
    - Removes any `ytd-enforcement-message-view-model` dialog/backdrop and resumes paused video.
    - Hides cards containing `Sponsored` or `Ad` badge text.
    - If `.ad-showing` / `.ad-interrupting` / `.ytp-ad-player-overlay` is ever active: mutes audio, clicks visible Skip buttons (`.ytp-skip-ad-button`, `.ytp-ad-skip-button`, `.ytp-ad-skip-button-modern`, `button[class*="skip-ad"]`, `button[aria-label^="Skip"]`, etc.) with synthetic pointer/mouse/click events, gently advances playback (`playbackRate = 8` + seeks once `readyState >= 1` and `duration` is finite), and restores prior `muted` and `playbackRate` once done.

### 5. Interactive Element Picker (`src/content/picker.js`)
- Injected on demand into the active tab via `chrome.scripting.executeScript` from the popup.
- Renders an isolated closed Shadow DOM overlay (`z-index: 2147483647`, `[hidden] { display: none !important; }`) with hover bounding-box highlight and tag/dimension tooltip.
- Supports mouse-wheel and button **Wider (Parent)** / **Narrower (Child)** traversal, stable CSS selector generation (skipping random CSS-in-JS hash tokens), live match counter, temporary **Preview**, and **Hide Element** persistence per domain.

### 6. Popup, Options UI & Clean Packaging (`src/popup/`, `src/options/`, `build/pack-dist.mjs`, `build/generate-icons.mjs`)
- **Popup (`src/popup/`):** Global toggle, per-site Pause/Resume, pending rule-change banner (`[hidden]`-safe) with 1-click **Reload tab**, blocked-request counter, Ads/Privacy/Annoyances switches, **Pick Element** launcher, and collapsible **Developer Match Log**.
- **Options (`src/options/`):** Allowlist manager, multi-line custom network rules editor, Element Picker cosmetic rules list, live MV3 quota panel (`getAvailableStaticRuleCount()`, dynamic count, active rulesets), and interactive `testMatchOutcome()` URL tester.
- **Asset Tooling:** `generate-icons.mjs` creates crisp 16/32/48/128 px PNG icons using pure Node `zlib` without image dependencies; `pack-dist.mjs` outputs a minimal `dist/` bundle excluding `node_modules`, `.cache`, `build`, `tests`, and dotfiles.

---

## Compiled Ruleset Breakdown (`rulesets/meta.json`)

| Ruleset | Compiled Rules | Regex Rules | Source Lists |
| :--- | ---: | ---: | :--- |
| `ads` | 58,682 | 0 | EasyList + Peter Lowe's Ad & Tracking List |
| `privacy` | 57,052 | 0 | EasyPrivacy |
| `annoyances` | 2,513 | 0 | EasyList Cookie (Fanboy Cookie Monster) + Fanboy Notifications |
| `redirects` | 14 | 0 | Curated SDK & YouTube anti-detection redirects (`ad_status.js`, `ad_break`, `pagead`, `adsbygoogle`, `gpt`, `ima3`, `analytics`) |
| **Total** | **118,261** | **0** | All within Chrome's 330k static pool & 1k regex cap |

- **Cosmetic Index:** `13,330` generic ad selectors, `15,313` generic annoyance selectors, `302` conditional ad selectors, `231` conditional annoyance selectors, and `26,588` domain entries (`280` unsupported procedural rules skipped).
- **Redirect Stubs:** `17` files synced in `resources/` (`16` `@adguard/scriptlets` stubs + `youtube-ad-status.js`).

---

## Project Structure

```text
shadow_blocker/
├── manifest.json                   # Chrome MV3 manifest (permissions, MAIN/ISOLATED YT scripts)
├── package.json                    # Build, list-update, dist, and test scripts
├── build/
│   ├── sources.json                # Upstream filter list URLs and rule budgets
│   ├── fetch-lists.mjs             # Downloads raw .txt lists into .cache/lists/
│   ├── compile-rules.mjs           # Converts lists to DNR JSON + cosmetic CSS/JSON
│   ├── pack-dist.mjs               # Copies runtime extension assets into dist/
│   └── generate-icons.mjs          # Pure-Node PNG shield icon generator
├── icons/                          # Extension icons (16, 32, 48, 128 px)
├── resources/                      # Local no-op JS/CSS/JSON/image & YT ad_status stubs
├── rulesets/                       # Pre-compiled DNR rulesets, CSS, and meta.json
├── src/
│   ├── background/
│   │   ├── storage.js              # Settings schema, validation, domain helpers
│   │   ├── dynamic-rules.js        # DNR rule syncing & CSS script registration
│   │   ├── cosmetic-resolver.js    # Per-host cosmetic + exception selector resolver
│   │   └── service-worker.js       # Lifecycle, badge counters, debug log, RPC
│   ├── content/
│   │   ├── cosmetic.js             # Domain cosmetic injector & scroll-unlock guard
│   │   ├── picker.js               # On-demand closed Shadow DOM Element Picker
│   │   ├── youtube-main.js         # MAIN-world stealth proxy, bait spoof & JSON pruner
│   │   └── youtube-dom.js          # YouTube sponsored CSS, skip/seek & enforcement guard
│   ├── popup/                      # Extension action popup UI
│   └── options/                    # Settings, custom rules, quotas & URL tester
├── tests/
│   └── shadow-blocker.test.mjs     # Node test suite (rulesets, DNR, cosmetic, YT stealth)
└── dist/                           # Clean unpacked extension output (generated)
```

---

## Quick Start (Chrome Developer Mode)

### Prerequisites
- **Node.js** `>= 22` (tested on `v26.15.0`)
- **Google Chrome** (or Chromium-based browser)

### 1. Install Dependencies & Build Clean Output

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
3. Click **Load unpacked** and select the generated `dist/` folder inside this repository.
4. Pin **Shadow Blocker** to your toolbar.

> **Tip:** Load `dist/` instead of the repository root so Chrome does not scan `node_modules/`, `.cache/`, or dotfiles. Whenever you modify files under `src/`, run `npm run build-dist` and click **Reload** on the extension card in `chrome://extensions`.

---

## Available npm Scripts & Testing

| Command | Description |
| :--- | :--- |
| `npm run fetch-lists` | Downloads latest filter lists defined in `build/sources.json` into `.cache/lists/` (supports `-- --offline`). |
| `npm run build-rules` | Compiles cached lists into `rulesets/*.json`, cosmetic CSS/domain maps, and syncs `resources/`. |
| `npm run build-dist` | Assembles a clean, ready-to-load unpacked extension directory at `dist/`. |
| `npm run update-rules` | Runs `fetch-lists`, `build-rules`, and `build-dist` in sequence. |
| `npm test` | Runs all 6 unit & integration suites via Node's built-in test runner (`node --test`). |

### What `tests/shadow-blocker.test.mjs` Verifies
1. `manifest.json` and all static rulesets pass MV3 structural validation, regex/total quotas, stub file existence, and priority hierarchy checks.
2. `extractCosmeticRules` handles `#@#` exceptions, domain exclusions (`~domain`), `>` child combinators, and skips scriptlets/extended syntax.
3. Compiled `youtube.com` cosmetic rules include ad-slot selectors, and `youtube-main.js` (executed in a `node:vm` sandbox) sets `google_ad_status`, masks `toString()`, short-circuits `fetch`/`sendBeacon` bait calls, and prunes `ytInitialPlayerResponse`, `ytplayer`, `JSON.parse`, `Response.prototype.json`, `enforcementMessageViewModel`, and sponsored feed items.
4. Domain normalization, subdomain hierarchy, and allowlist matching behave accurately.
5. `parseCustomNetworkRule` and `buildDynamicRules` enforce allowlist (`10,000,000`) and user-block (`3,000,000`) priorities, global pause clearing, and `excludeMatches` patterns.
6. `resolveCosmeticSelectorsForHost` applies hierarchy inheritance, `#@#` overrides, allowlist deactivation, and custom cosmetic rule precedence.

---

## Chrome Web Store Note

`manifest.json` includes the `"declarativeNetRequestFeedback"` permission so the Popup **Developer Match Log** (`onRuleMatchedDebug`) and **Options URL Tester** (`testMatchOutcome`) work locally in Developer Mode. Before publishing to the Chrome Web Store, remove `"declarativeNetRequestFeedback"` from `manifest.json` (or strip it in a release build) and consider capping default-enabled static rules if targeting users with multiple blockers installed.

---

## Future Improvements

- **Extended Procedural Cosmetic Engine:** Add lightweight runtime support for `#?#` extended selectors (`:has-text()`, `:upward()`, `:remove()`) skipped during static CSS extraction (`280` rules currently skipped).
- **Differential Dynamic Filter Subscriptions:** Allow subscribing to custom filter list URLs directly from the Options page by compiling diffs into dynamic DNR rules (`updateDynamicRules`, up to Chrome's 30,000 limit) without requiring a local Node rebuild.
- **General Scriptlet Injection Runtime (`+js(...)`):** Bundle a curated set of safe, local anti-adblock scriptlets (e.g., `set-constant`, `abort-on-property-read`, `prevent-fetch`) for sites beyond YouTube.
- **Strict / Compact Preset Mode:** Add a `--compact` build option capping default-enabled static rules under Chrome's `30,000` `GUARANTEED_MINIMUM_STATIC_RULES` ceiling for profiles running multiple content-blocking extensions simultaneously.
- **Profile Import & Export:** Export and import allowlists, custom network rules, and Element Picker selectors as JSON or standard Adblock `.txt` filter syntax.
- **Automated Browser E2E Verification:** Add Playwright/Puppeteer tests launching Chromium with `--load-extension=./dist` to verify live network blocking, YouTube playback, Element Picker persistence, and popup toggles automatically.
- **Cross-Browser Packaging & CWS Build Mode:** Add a production build flag (`--release`) to strip `declarativeNetRequestFeedback` and emit browser-specific manifest adjustments for Firefox MV3 / Edge.
