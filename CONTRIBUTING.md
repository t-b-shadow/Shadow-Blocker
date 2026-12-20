# Contributing to Shadow Blocker

Thank you for helping improve **Shadow Blocker**! Every bug report, broken-site report, filter enhancement, and pull request makes the project stronger.

---

## Development Setup

### Prerequisites
- **Node.js** `>= 22`
- **Google Chrome** (or a Chromium-based browser supporting Manifest V3)

### Local Workflow

```bash
# 1. Clone and install dependencies
git clone https://github.com/t-b-shadow/Shadow-Blocker.git
cd Shadow-Blocker
npm install

# 2. Assemble Chrome & Firefox builds in dist/
npm run build-dist

# 3. Run the automated test suite (12 suites)
npm test
```

> **Note:** Compiled filter rulesets in `rulesets/` are committed so `npm run build-dist` and `npm test` work offline right after cloning. Only run `npm run fetch-lists` (or `npm run update-rules`) when intentionally refreshing upstream lists into `.cache/lists/`.

### Loading in Chrome & Firefox

1. **Chrome:** Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select **`dist/chrome/`** (never load the repo root directly).
2. **Firefox:** Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on...**, and select **`dist/firefox/manifest.json`**.
3. After making edits under `src/`, `chrome/`, or `firefox/`, run `npm run build-dist` and reload the extension in the browser.

---

## Useful Build Commands

| Command | Purpose |
| :--- | :--- |
| `npm test` | Run all Node unit & VM tests in `tests/shadow-blocker.test.mjs` |
| `npm run build-dist` | Build Chrome (`dist/chrome/`) & Firefox (`dist/firefox/`) targets |
| `npm run build-cws` | Build Chrome Web Store target (`dist/chrome-cws/`) |
| `npm run build-compact` | Compile `< 30k` compact static ruleset build + pack `dist/` (requires `.cache/lists/`) |
| `npm run update-rules` | Fetch fresh upstream lists, recompile `rulesets/`, and rebuild `dist/` |
| `npm run package-release` | Build Chrome Dev, Chrome CWS & Firefox release `.zip` bundles + `SHA256SUMS.txt` in `release/` |

---

## Coding Standards

- **Zero `eval()`:** All runtime rules, scriptlets, and procedural filters must execute safely without `eval`, `new Function`, or remote executable downloads (strict Chrome MV3 CSP compliance).
- **Stay within MV3 quotas:** Keep total static rules bounded properly, dynamic rules under `30,000` (with disjoint ID ranges defined in `src/background/storage.js`), and regex rules RE2-compatible.
- **No noisy diffs in `rulesets/`:** Do not commit recompiled `rulesets/*.json` timestamp churn unless intentionally updating upstream filter lists in a dedicated PR.
- **Verify before opening a PR:**
  1. Ensure `npm test` passes completely (`pass 11, fail 0`).
  2. Run `node --check` on modified JavaScript files.
  3. Smoke-test your change in Chrome (`dist/chrome/`) and/or Firefox (`dist/firefox/`).

---

## Reporting Issues

- For broken pages, YouTube issues, or UI bugs, use the **Bug Report** issue template and include exact steps + entries from the **Shadow Blocker** DevTools (`F12`) tab.
- For missed ads, popups, or cookie banners, use the **Missed Ad / Filter Issue** template with the domain and blocking mode enabled.
