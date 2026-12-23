# Privacy Policy

**Shadow Blocker** is built with strict privacy-first defaults.

## What Data Shadow Blocker Stores Locally
- **Settings & Rules:** Your enabled shields, allowlisted sites, per-site switches, 3rd-party Host Matrix overrides, custom filters, and optional subscription URLs are saved locally in `chrome.storage.local` (or Firefox WebExtension local storage).
- **Blocking Counters:** Lifetime and 14-day blocking counters are stored only on your device (`storage.local` and `window.localStorage` under `shadowBlockerLifetimeStats`).
- **Live Match Logs:** Recent matched request URLs (in Chrome Developer Mode, Firefox read-only `webRequest` telemetry, or popup blocking) are kept strictly in RAM for live inspection and cleared when the browser/tab closes or when you click **Clear**.

## Data Never Collected or Sold
- Shadow Blocker contains **zero telemetry, analytics, tracking pixels, crash reporters, or third-party ad SDKs**.
- Shadow Blocker does **not** transmit your browsing history, page contents, or blocked URL lists to any Shadow Blocker server.
- On Firefox MV3, Shadow Blocker requests the read-only `webRequest` permission (without `webRequestBlocking`) solely to detect locally blocked/redirected requests from Firefox's `declarativeNetRequest` engine so your in-browser tab counter, toolbar badge, Lifetime Dashboard, and Developer Match Log reflect real blocking activity; no browsing data ever leaves your device.

## Optional Network Connections Initiated by the User
1. **Browser Account Sync (opt-in):** When you enable Auto-Sync or click Push/Pull Sync, your settings and rule strings sync only through your signed-in browser vendor's native `storage.sync` service.
2. **Filter Subscriptions & Live Quick Fixes:** When Live Quick Fixes auto-sync is enabled (`uAssets quick-fixes.txt`) or when you add external filter list URLs, Shadow Blocker makes plain read-only HTTPS `GET` requests directly to those list URLs and compiles them locally into static data rules with zero `eval()` or remote code execution.
