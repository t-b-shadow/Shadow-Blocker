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

# 2. Assemble the clean unpacked extension in dist/
npm run build-dist

# 3. Run the automated test suite (11 suites)
npm test
```

> **Note:** Compiled filter rulesets in `rulesets/` are committed so `npm run build-dist` and `npm test` work offline right after cloning. Only run `npm run fetch-lists` (or `npm run update-rules`) when intentionally refreshing upstream lists into `.cache/lists/`.

### Loading in Chrome

1. Open `chrome://extensions`.
2. Toggle **Developer mode** ON.
3. Click **Load unpacked** and select the **`dist/`** directory (never load the repo root directly so Chrome skips `node_modules/`, `.cache/`, `build/`, and `tests/`).
4. After making edits under `src/`, run `npm run build-dist` and click **Reload** on Shadow Blocker in `chrome://extensions`.

---

## Useful Build Commands

| Command | Purpose |
| :--- | :--- |
| `npm test` | Run all Node unit & VM tests in `tests/shadow-blocker.test.mjs` |
| `npm run build-dist` | Copy extension files into clean `dist/` |
| `npm run build-compact` | Compile `< 30k` compact static ruleset build + pack `dist/` (requires `.cache/lists/`) |
| `npm run update-rules` | Fetch fresh upstream lists, recompile `rulesets/`, and rebuild `dist/` |
| `npm run package-release` | Build both full & compact release `.zip` bundles + `SHA256SUMS.txt` in `release/` |

---

## Coding Standards

- **Zero `eval()`:** All runtime rules, scriptlets, and procedural filters must execute safely without `eval`, `new Function`, or remote executable downloads (strict Chrome MV3 CSP compliance).
- **Stay within MV3 quotas:** Keep total static rules bounded properly, dynamic rules under `30,000` (with disjoint ID ranges defined in `src/background/storage.js`), and regex rules RE2-compatible.
- **No noisy diffs in `rulesets/`:** Do not commit recompiled `rulesets/*.json` timestamp churn unless intentionally updating upstream filter lists in a dedicated PR.
- **Verify before opening a PR:**
  1. Ensure `npm test` passes completely (`pass 11, fail 0`).
  2. Run `node --check` on modified JavaScript files.
  3. Smoke-test your change inside Chrome with `dist/` loaded unpacked.

---

## Reporting Issues

- For broken pages, YouTube issues, or UI bugs, use the **Bug Report** issue template and include exact steps + entries from the **Shadow Blocker** DevTools (`F12`) tab.
- For missed ads, popups, or cookie banners, use the **Missed Ad / Filter Issue** template with the domain and blocking mode enabled.
