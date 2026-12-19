# Shadow Blocker

A fast, privacy-first **Chrome Manifest V3** ad, tracker, cookie-banner, and YouTube ad blocker built for local development and power users in **Developer Mode**.

Shadow Blocker runs natively on Chrome's `declarativeNetRequest` engine with pre-compiled open-source filter lists, zero Acceptable Ads whitelisting, local no-op redirect stubs, domain-aware cosmetic hiding, a dedicated YouTube player/feed blocker, and an interactive Element Picker.

---

## Key Features

- **Native Network Blocking (`declarativeNetRequest`)**
  - Compiles **118,261** static DNR rules across **4 rulesets** from upstream community lists (*EasyList*, *Peter Lowe's Ad & Tracking List*, *EasyPrivacy*, *EasyList Cookie*, and *Fanboy Notifications*) with zero truncation and `0` regex quota pressure.
  - Evaluates rules inside Chrome's C++ network stack with minimal memory and CPU overhead.
- **Cosmetic Hiding & Exception Safety (`#@#`)**
  - Injects **13,330** generic ad selectors and **15,313** cookie/annoyance selectors natively at `document_start` via `chrome.scripting.registerContentScripts`.
  - Resolves **26,588** domain-scoped rule maps plus **533** conditional generic selectors (`302` ads, `231` annoyances) while honoring `#@#` site exceptions so legitimate UI elements are preserved.
  - Includes conservative scroll-unlock recovery when hidden cookie overlays leave `overflow: hidden` on `html` or `body`.
- **YouTube Sponsored, Player Ad & Anti-Detection Engine**
  - **MAIN-world stealth pruner (`src/content/youtube-main.js`):** Intercepts `ytInitialPlayerResponse`, `ytInitialData`, `ytplayer`, `JSON.parse`, `window.fetch`, `Response.prototype.json/text`, `navigator.sendBeacon`, and `XMLHttpRequest` for `/youtubei/v1/` endpoints to strip `adPlacements`, `playerAds`, `adSlots`, `adBreakHeartbeatParams`, `enforcementMessageViewModel`, `adBlockMessageRenderer`, and sponsored feed items. Short-circuits ad-bait/telemetry calls locally with synthetic `200 OK` responses, sets `google_ad_status = 1`, masks patched native function signatures (`toString()`), and avoids generic `.adsbox` CSS bait traps on YouTube.
  - **DOM & Player fallback (`src/content/youtube-dom.js`):** Hides sponsored cards/banners and enforcement prompts, and automatically mutes, advances, and clicks visible Skip buttons if a player ad enters `.ad-showing` or `.ad-interrupting`.
- **Local Redirect Stubs (`resources/`)**
  - Ships **17** harmless local stub files (from `@adguard/scriptlets` plus `youtube-ad-status.js`) exposed via `web_accessible_resources` so pages expecting ad SDK scripts or YouTube `ad_status.js` / `ad_break` / `pagead` calls resolve cleanly with `200 OK` instead of `net::ERR_BLOCKED_BY_CLIENT`.
- **Interactive Element Picker (`src/content/picker.js`)**
  - Isolated closed Shadow DOM overlay with element highlighting, mouse-wheel / button parent-child depth stepping, live selector preview, and persistent per-hostname CSS rules.
- **Popup & Developer Diagnostics (`src/popup/`, `src/options/`)**
  - **Popup:** Global On/Off toggle, per-site Pause/Resume (`allowAllRequests` at priority `10,000,000`), layer toggles (*Ads & Banners*, *Trackers & Privacy*, *Cookie Banners & Annoyances*), native toolbar badge counters, Pick Element trigger, and an expandable live **Developer Match Log** powered by `onRuleMatchedDebug`.
  - **Options:** Allowlist manager, custom network rule editor (`||domain.com^`, `@@||allowed.com^`, URL patterns), saved cosmetic rule viewer, live MV3 quota metrics (`getAvailableStaticRuleCount()`), and an interactive `testMatchOutcome()` URL rule tester.

---

## Architecture Overview

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                         Chrome Browser Stack                            │
│                                                                         │
│  1. Network Layer (C++)                                                 │
│     declarativeNetRequest ──► Static Rulesets (ads/privacy/annoyances)  │
│                           ──► Curated Redirects (/resources/*.js)       │
│                           ──► Dynamic Rules (allowlists & user blocks)  │
│                                                                         │
│  2. Page Injection Layer (document_start)                               │
│     chrome.scripting      ──► cosmetic-ads.css & cosmetic-annoyances.css│
│     cosmetic.js           ──► Domain selectors + #@# exception filters  │
│     youtube-main.js (MAIN)──► Prunes player/feed JSON ad payloads       │
│     youtube-dom.js        ──► Hides sponsored cards + auto-skips ads    │
│                                                                         │
│  3. Control & Telemetry Layer                                           │
│     service-worker.js     ──► Storage sync, badge count, debug logs     │
│     popup / options / picker ──► User controls, custom rules, URL test  │
└─────────────────────────────────────────────────────────────────────────┘
```

### Compiled Ruleset Breakdown (`rulesets/meta.json`)

| Ruleset | Compiled Rules | Regex Rules | Source Lists |
| :--- | ---: | ---: | :--- |
| `ads` | 58,682 | 0 | EasyList + Peter Lowe's Ad & Tracking List |
| `privacy` | 57,052 | 0 | EasyPrivacy |
| `annoyances` | 2,513 | 0 | EasyList Cookie (Fanboy Cookie Monster) + Fanboy Notifications |
| `redirects` | 14 | 0 | Curated SDK & YouTube anti-detection redirects (`ad_status.js`, `ad_break`, `pagead`, `adsbygoogle`, `gpt`, `ima3`, `analytics`) |
| **Total** | **118,261** | **0** | All within Chrome's 330k static pool & 1k regex cap |

---

## Project Structure

```text
shadow_blocker/
├── manifest.json                   # Chrome Manifest V3 extension manifest
├── package.json                    # Build, list-update, dist, and test scripts
├── build/
│   ├── sources.json                # Upstream filter list URLs and rule budgets
│   ├── fetch-lists.mjs             # Downloads raw .txt lists into .cache/lists/
│   ├── compile-rules.mjs           # Converts lists to DNR JSON + cosmetic CSS/JSON
│   ├── pack-dist.mjs               # Copies runtime extension assets into dist/
│   └── generate-icons.mjs          # Pure-Node PNG shield icon generator
├── icons/                          # Extension icons (16, 32, 48, 128 px)
├── resources/                      # Local no-op JS/CSS/JSON/image redirect stubs
├── rulesets/                       # Pre-compiled DNR rulesets, CSS, and meta.json
├── src/
│   ├── background/
│   │   ├── storage.js              # Settings schema, validation, domain helpers
│   │   ├── dynamic-rules.js        # DNR rule syncing & CSS script registration
│   │   ├── cosmetic-resolver.js    # Per-host cosmetic + exception selector resolver
│   │   └── service-worker.js       # Lifecycle, badge counters, debug log, RPC
│   ├── content/
│   │   ├── cosmetic.js             # Domain cosmetic injector & scroll-unlock guard
│   │   ├── picker.js               # On-demand Shadow DOM Element Picker
│   │   ├── youtube-main.js         # MAIN-world YouTube JSON/fetch/XHR pruner
│   │   └── youtube-dom.js          # YouTube sponsored CSS + auto-skip fallback
│   ├── popup/                      # Extension action popup UI
│   └── options/                    # Settings, custom rules, quotas & URL tester
├── tests/
│   └── shadow-blocker.test.mjs     # Node test suite (rulesets, DNR, cosmetic, YT)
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

## Available npm Scripts

| Command | Description |
| :--- | :--- |
| `npm run fetch-lists` | Downloads latest filter lists defined in `build/sources.json` into `.cache/lists/` (supports `-- --offline`). |
| `npm run build-rules` | Compiles cached lists into `rulesets/*.json`, cosmetic CSS/domain maps, and syncs `resources/`. |
| `npm run build-dist` | Assembles a clean, ready-to-load unpacked extension directory at `dist/`. |
| `npm run update-rules` | Runs `fetch-lists`, `build-rules`, and `build-dist` in sequence. |
| `npm test` | Runs unit & integration checks via Node's built-in test runner (`node --test`). |

---

## Chrome Web Store Note

`manifest.json` includes the `"declarativeNetRequestFeedback"` permission so the Popup **Developer Match Log** (`onRuleMatchedDebug`) and **Options URL Tester** (`testMatchOutcome`) work locally in Developer Mode. If you decide to package and publish Shadow Blocker to the Chrome Web Store, remove `"declarativeNetRequestFeedback"` from `manifest.json` (or strip it during a production build) and keep total default-enabled static rules conservative if users run multiple blockers side by side.

---

## Future Improvements

- **Extended Procedural Cosmetic Engine:** Add lightweight runtime support for `#?#` extended selectors (`:has-text()`, `:upward()`, `:remove()`) skipped during static CSS extraction (`280` rules currently skipped).
- **Differential Dynamic Filter Subscriptions:** Allow subscribing to custom filter list URLs directly from the Options page by compiling diffs into dynamic DNR rules (`updateDynamicRules`, up to Chrome's 30,000 limit) without requiring a local Node rebuild.
- **General Scriptlet Injection Runtime (`+js(...)`):** Bundle a curated set of safe, local anti-adblock scriptlets (e.g., `set-constant`, `abort-on-property-read`, `prevent-fetch`) for sites beyond YouTube.
- **Strict / Compact Preset Mode:** Add a `--compact` build option capping default-enabled static rules under Chrome's `30,000` `GUARANTEED_MINIMUM_STATIC_RULES` ceiling for profiles running multiple content-blocking extensions simultaneously.
- **Profile Import & Export:** Export and import allowlists, custom network rules, and Element Picker selectors as JSON or standard Adblock `.txt` filter syntax.
- **Automated Browser E2E Verification:** Add Playwright/Puppeteer tests launching Chromium with `--load-extension=./dist` to verify live network blocking, YouTube playback, Element Picker persistence, and popup toggles automatically.
- **Cross-Browser Packaging & CWS Build Mode:** Add a production build flag (`--release`) to strip `declarativeNetRequestFeedback` and emit browser-specific manifest adjustments for Firefox MV3 / Edge.
