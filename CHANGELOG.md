# Changelog

All notable changes to **Shadow Blocker** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and uses Semantic Versioning.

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
