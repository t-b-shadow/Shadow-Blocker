# Changelog

All notable changes to **Shadow Blocker** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and uses Semantic Versioning.

---

## [1.1.2] - 2026-12-23

Firefox coverage upgrade, consensus-ranked compact rule compiler (`29,897 <= 30,000`), live Firefox DNR telemetry/badge counters, and OFF-state badge fixes.

### Added
- **Expanded Ad, Analytics, Social, OEM, CMP, Email & Affiliate Coverage (`build/sources.json`, `THIRD_PARTY_NOTICES.md`):**
  - Added **uAssets Filters**, **uAssets Privacy**, **AdGuard Mobile Ads**, **AdGuard Tracking Protection**, **HaGeZi Multi Light**, **AdGuard Cookie Notices**, and **AdGuard Social Media** (`62,886` ads, `98,000` privacy, `4,536` annoyances, `73,395` security, `21` redirects = `238,838` total compiled rules in Chrome builds).
  - Added curated third-party-only DNR fallback rules in `build/compile-rules.mjs` for verified upstream gaps (`ads.tritondigital.com`, `admob.googleapis.com`, `ironsource.mobi`, `ads.huawei.com`, `ngfts.lge.com`, `smartclip.com`, `dai.google.com`, `tkqlhce.com`, `snap.licdn.com`, `tagmanager.google.com`, `app.posthog.com`, `eu.posthog.com`, `rudderstack.com`, `xp.apple.com`, `pi.pardot.com`, `pixel.mailchimp.com`, `click.mailchimp.com`, `t.yesware.com`, `cdn.dynamicyield.com`, `clientstream.launchdarkly.com`, `firebase-settings.crashlytics.com`, `browser.sentry-cdn.com`, `static.klaviyo.com`, `a.klaviyo.com`, `vk.com/rtrg`, `widgets.pinterest.com`, `fundingchoicesmessages.google.com`, `api.onesignal.com`).
- **Live Firefox Block Counters, Toolbar Badge & Dashboard Stats (`firefox/manifest.json`, `firefox/platform.js`, `src/background/service-worker.js`):**
  - Added read-only `webRequest` permission (`onBeforeRedirect` + `onErrorOccurred` for `NS_ERROR_ABORT`, without `webRequestBlocking`) paired with local ruleset matching to power real-time `This tab` counters, Lifetime Dashboard stats, Developer Match Logs, and per-tab `syncTabBadge()` toolbar badges in Firefox MV3.

### Changed
- **Consensus-Ranked Compact Budget & Firefox 30k Static Quota (`build/compile-rules.mjs`, `build/pack-dist.mjs`, `build/package-release.mjs`):**
  - Added multi-list `buildDomainConsensusMap()` scoring in `scoreRuleForCompactBudget()`, bounded narrow/`firstParty`/site-specific `allow` exceptions so they cannot crowd out blocking rules, and added `expandAndTrimSecurityRules()` so `security` pairs subresource malware blocks with `main_frame` warning redirects.
  - Rebalanced Firefox's `<= 30,000` static DNR budget to `29,897` rules (`10,500` ads, `15,500` privacy, `2,900` annoyances, `976` security, `21` redirects, `< 2 MB` per JSON file), preserving `130/130` safe missed ad/tracker/CMP/OEM/affiliate domains between full Chrome and compact Firefox.
- **Privacy Policy (`PRIVACY.md`):**
  - Documented Firefox's read-only `webRequest` permission used solely for in-browser local telemetry.

### Fixed
- **Stuck `OFF` Toolbar Badge (`configureBadge`, `TOGGLE_GLOBAL`):**
  - Always clears/resets the `'OFF'` badge text before re-applying badge options when protection is re-enabled, syncs open tabs cleanly on toggle, and guards `syncAllRulesWithChrome` / `syncEnabledStaticRulesets` (`Promise.allSettled` + per-ruleset fallback).
- **Popup Platform Pill (`src/popup/`):**
  - Updated `#platform-badge` dynamically (`DEV` in Chrome Developer Mode, `FF MV3` in Firefox, `MV3` in CWS).

---

## [1.1.1] - 2026-12-20

Firefox MV3 & AMO validation fixes on top of `v1.1.0`.

### Fixed
- **Firefox DNR ResourceType Compatibility (`webtransport` / `webbundle`):**
  - Added `UNSUPPORTED_DNR_RESOURCE_TYPES` (`['webtransport', 'webbundle']` on Firefox, `[]` on Chrome) and shared `sanitizeDnrRulesForPlatform()` in `src/background/filter-utils.js`.
  - Automatically stripped Chrome-only `webtransport` and `webbundle` types from `dist/firefox/rulesets/*.json`, runtime dynamic rules (`dynamic-rules.js`), and session allowlist rules (`syncSessionAllowlistRules` / **Pause once**) without removing matching rules or modifying Chrome builds.
- **AMO `FILE_TOO_LARGE` Ruleset Sharding (`build/pack-dist.mjs`):**
  - Automatically splits compiled Firefox static rulesets exceeding `4 MB` (`ads`, `privacy`, `security`) into `<= 4 MB` shards (`ads_2`, `privacy_2`, `security_2`, `security_3`, keeping `<= 10` total enabled rulesets) so `web-ext lint` passes with zero `FILE_TOO_LARGE` errors.
  - Updated `syncEnabledStaticRulesets()` and `recordMatchForStats()` so shard IDs toggle and aggregate stats seamlessly under their parent category.
- **AMO Manifest & API Linter Cleanups:**
  - Set `gecko.strict_min_version` to `"140.0"` and `gecko_android.strict_min_version` to `"142.0"` in `firefox/manifest.json` matching Firefox's `data_collection_permissions` schema.
  - Moved `chrome.declarativeNetRequest.onRuleMatchedDebug` strictly into `chrome/platform.js` (`registerDnrDebugListener`), clearing `UNSUPPORTED_API` linter warnings in Firefox.

---

## [1.1.0] - 2026-12-20

Cross-browser refactor supporting both **Google Chrome MV3** and **Mozilla Firefox MV3** (`>= 128`) from a shared codebase (`root` + `chrome/` + `firefox/`).

### Added
- **Cross-Browser Platform Architecture:**
  - Canonical [manifest.common.json](manifest.common.json) merged cleanly per target via `build/manifest-builder.mjs` into `dist/chrome/`, `dist/chrome-cws/`, and `dist/firefox/`.
  - Chrome target (`chrome/manifest.json`, `chrome/platform.js`) supporting `service_worker`, `contentSettings` per-site JavaScript toggle, `declarativeNetRequestFeedback` debug streaming, URL Match Tester, and `30,000` dynamic rule quota (with `--target=chrome-cws` stripping debug feedback permission).
  - Firefox target (`firefox/manifest.json`, `firefox/platform.js`) with `browser_specific_settings.gecko`, `background.scripts` (`type: "module"`), `data_collection_permissions`, Promise/callback `privacy` WebRTC handling, and safe fallbacks for Chrome-only APIs.
  - Platform abstraction bridge (`src/platform/index.js`, `src/platform/target.js`) replaced per build target inside `dist/<browser>/src/platform/target.js`.
- **Dynamic Quota & Documentation Additions:**
  - Priority-preserving `capDynamicRules` in `src/background/dynamic-rules.js` automatically enforcing Firefox's `5,000` dynamic DNR ceiling without dropping high-priority allowlists, Host Matrix, Site Policies, or user rules.
  - [PRIVACY.md](PRIVACY.md) store compliance disclosure and 12th cross-browser test suite in `tests/shadow-blocker.test.mjs`.

### Changed
- **Capability-Aware UI & Developer Tooling:** Popup (`No JS` pill & log hint), Options (`renderQuotas` null-safe capacity display, URL Match Tester fallback, Sync controls), and DevTools panel dynamically adapt to `capabilities` reported by the background platform layer.
- **Multi-Target Build, CI & Release Packaging:** Updated `build/pack-dist.mjs`, `build/package-release.mjs`, `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `README.md`, and `CONTRIBUTING.md` to emit `chrome-dev`, `chrome-cws`, `firefox-full`, and `firefox-compact` artifacts.

---

## [1.0.0] - 2026-12-19

First public open-source release of **Shadow Blocker** (Chrome Manifest V3).

### Added
- **Multi-Layer MV3 Blocking Engine:**
  - Compiled static DNR rulesets (`ads`, `privacy`, `annoyances`, `security`, `redirects`) with full (`191,836` rules) and `--compact` (`< 30,000` guaranteed rules via `npm run build-compact`) modes.
  - Precedence-ordered dynamic DNR rules for permanent/session allowlisting (`10,000,000`), 3rd-party Host Matrix overrides (`4.5M–4.6M`), strict per-site modes (`4,000,000`), user rules (`3,000,000`), curated redirects (`2,000,000`), URL tracking parameter stripping (`1,500,000`), `modifyHeaders` hardening (`1,400,000`), live `quick-fixes.txt` hotfixes (`600,000`), and subscriptions (`500,000`).
- **YouTube Anti-Detection & Player Shield:**
  - Local `200 OK` redirect stubs (`youtube-ad-status.js`, `noopjson.json`, `noopjs.js`, transparent pixel), `MAIN`-world stealth engine (`youtube-main.js`) with `Function.prototype.toString` masking, 17s stall-timer acceleration, SSAP/player rescue, JSON payload pruning, and DOM/seek-safe skip fallback (`youtube-dom.js`).
- **Cosmetic, Procedural, Scriptlet & Privacy Shields:**
  - Domain cosmetic CSS with `#@#` exceptions, extended procedural filters (`:has-text()`, `:-abp-contains()`, `:has()`, `:upward()`, `:matches-css()`, `:style()`, `:remove-attr()`, `:remove()`), offline-bundled `MAIN`-world scriptlets (`rulesets/scriptlets-bundle.js`), popup/popunder blocker, notification-prompt shield, bounce-link unwrapper, ETag header stripping, WebRTC IP leak guard (`chrome.privacy`), per-site JavaScript blocking (`chrome.contentSettings`), and security warning interstitial (`src/blocked/`).
- **Custom Rule Power Tools:**
  - Support for ABP custom modifiers (`$script`, `$3p`/`$1p`, `$domain=`, `$document`, `$removeparam=`, `$csp=`, `$badfilter`, `$match-case`), RE2-safe `/regex/` network rules, external subscriptions, regional presets, and live `uAssets quick-fixes.txt` 24h auto-sync.
- **Interactive UI & Developer Tooling:**
  - Extension Popup with per-site toggles, **No JS** toggle, session **Pause Once**, collapsible **3rd-Party Host Matrix** (`Block | Def | Allow`), Shadow DOM **Element Zapper** (`Alt+Z`) & **Element Picker** (`Alt+X`), plus quick site pause (`Alt+Shift+P`).
  - 5-tab Settings & Lifetime Analytics Dashboard (`src/options/`) with 14-day blocking chart (`dd/mm` axis, `dd/mm/yy` tooltips), latest-20 Live Logger, Host Matrix rule manager, MV3 quota monitor, `testMatchOutcome()` tester, Chrome Account Sync chunking, and JSON export/import.
  - Native **Shadow Blocker** panel in Chrome DevTools (`F12`) for live request/cosmetic streaming and 1-click rules.
  - 11 automated test suites (`tests/shadow-blocker.test.mjs`) and release `.zip` packaging (`build/package-release.mjs`).
