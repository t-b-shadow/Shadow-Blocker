# Third-Party Notices & Attributions

Shadow Blocker's extension source code (`src/`, `build/`, `tests/`) is licensed under the [MIT License](LICENSE) (`Copyright (c) 2026 Md. Mehedi Hasan`).

Pre-compiled rulesets in `rulesets/`, bundled scriptlet/redirect resources in `resources/`, and build-time compilation tools rely on the following open-source projects and community-maintained filter lists, each governed by its respective upstream license:

---

## Upstream Filter Lists (`build/sources.json`)

| Category | Filter List | Source URL |
| :--- | :--- | :--- |
| `ads` | **EasyList** | https://easylist.to/easylist/easylist.txt |
| `ads` | **Peter Lowe Ad & Tracking List** | https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=0&mimetype=plaintext |
| `ads` | **uAssets Quick Fixes** | https://ublockorigin.github.io/uAssets/filters/quick-fixes.txt |
| `privacy` | **EasyPrivacy** | https://easylist.to/easylist/easyprivacy.txt |
| `annoyances` | **EasyList Cookie (Fanboy Cookie Monster)** | https://secure.fanboy.co.nz/fanboy-cookiemonster.txt |
| `annoyances` | **Fanboy Notifications** | https://easylist-downloads.adblockplus.org/fanboy-notifications.txt |
| `security` | **URLHaus Malware Filter** | https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-agh.txt |
| `security` | **Phishing Filter** | https://malware-filter.gitlab.io/malware-filter/phishing-filter-agh.txt |
| `security` | **NoCoin Cryptominer List** | https://raw.githubusercontent.com/hoshsadiq/adblock-nocoin-list/master/nocoin.txt |

Optional regional presets in `src/background/regional-lists.js` reference publicly maintained EasyList / Fanboy / community language lists fetched on demand when enabled by the user.

---

## Build-Time Compiler & Scriptlet Libraries

- **`@adguard/dnr-converter`** — Translates Adblock/ABP syntax rules into Chrome Manifest V3 `declarativeNetRequest` JSON rulesets (`npm` dependency in `package.json`).
- **`@adguard/agtree`** — Filter list & cosmetic syntax AST parser.
- **`@adguard/scriptlets`** — Community scriptlet and redirect stub definitions bundled offline at build time into `rulesets/scriptlets-bundle.js` and `resources/`.

All trademarks, list names, and upstream rule authors remain the property of their respective maintainers.
