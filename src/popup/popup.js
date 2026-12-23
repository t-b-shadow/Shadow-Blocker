import {
  readLocalLifetimeStats,
  writeLocalLifetimeStats,
} from '../background/lifetime-store.js';

const globalToggle = document.getElementById('global-toggle');
const platformBadgeEl = document.getElementById('platform-badge');
const totalRulesMeta = document.getElementById('total-rules-meta');
const siteHostname = document.getElementById('site-hostname');
const sessionToggleBtn = document.getElementById('session-toggle-btn');
const siteToggleBtn = document.getElementById('site-toggle-btn');
const blockedCountEl = document.getElementById('blocked-count');
const lifetimeCountEl = document.getElementById('lifetime-count');
const zapperBtn = document.getElementById('zapper-btn');
const pickerBtn = document.getElementById('picker-btn');
const reloadBanner = document.getElementById('reload-banner');
const reloadTabBtn = document.getElementById('reload-tab-btn');
const logCountEl = document.getElementById('log-count');
const logListEl = document.getElementById('log-list');
const matrixCountEl = document.getElementById('matrix-count');
const hostMatrixListEl = document.getElementById('host-matrix-list');
const openDashboardLoggerLink = document.getElementById('open-dashboard-logger-link');
const optionsBtn = document.getElementById('options-btn');
const rulesetToggles = [...document.querySelectorAll('input[data-ruleset]')];
const policyButtons = [...document.querySelectorAll('.policy-pill[data-policy]')];

let currentState = null;
let loadedThirdPartyHosts = [];

// Instant hydration from window.localStorage before async worker roundtrip
const cachedStats = readLocalLifetimeStats();
lifetimeCountEl.textContent = (cachedStats.totalBlocked ?? 0).toLocaleString();

function sendMessage(payload) {
  return chrome.runtime.sendMessage(payload);
}

function renderMatchedLogs(matches, capabilities = null) {
  logCountEl.textContent = String(matches.length);
  logListEl.textContent = '';

  if (matches.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-note';
    empty.textContent = capabilities && !capabilities.dnrDebugFeedback
      ? (capabilities.dnrFeedbackNote || 'Popup blocks appear here; live DNR match log requires Chrome Developer Mode.')
      : 'No requests matched on this tab yet.';
    logListEl.appendChild(empty);
    return;
  }

  for (const item of matches) {
    const card = document.createElement('div');
    card.className = 'log-item';

    const head = document.createElement('div');
    head.className = 'log-item-head';
    const typeSpan = document.createElement('span');
    typeSpan.textContent = item.type || 'request';
    const ruleSpan = document.createElement('span');
    ruleSpan.textContent = `${item.rulesetId} #${item.ruleId}`;
    head.append(typeSpan, ruleSpan);

    const urlDiv = document.createElement('div');
    urlDiv.className = 'log-url';
    urlDiv.textContent = item.url;

    card.append(head, urlDiv);
    logListEl.appendChild(card);
  }
}

function renderHostMatrix(state) {
  if (!hostMatrixListEl || !matrixCountEl) return;
  const { activeTab, settings, siteAllowlisted, siteSessionPaused, blockedHosts, siteMatrix } = state;
  const siteHost = activeTab?.hostname;
  const disabled = !siteHost || !settings.enabledGlobal || siteAllowlisted || siteSessionPaused;
  const blockedSet = new Set(blockedHosts || []);

  const allHosts = new Set([
    ...(blockedHosts || []),
    ...loadedThirdPartyHosts,
    ...Object.keys(siteMatrix || {}),
  ]);
  if (siteHost) allHosts.delete(siteHost);

  const sorted = [...allHosts].sort((a, b) => {
    const aPin = Boolean(siteMatrix?.[a] || blockedSet.has(a));
    const bPin = Boolean(siteMatrix?.[b] || blockedSet.has(b));
    if (aPin !== bPin) return aPin ? -1 : 1;
    return a.localeCompare(b);
  });

  matrixCountEl.textContent = String(sorted.length);
  hostMatrixListEl.textContent = '';

  if (sorted.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-note';
    empty.textContent = 'No third-party hosts observed on this tab yet.';
    hostMatrixListEl.appendChild(empty);
    return;
  }

  for (const tpHost of sorted.slice(0, 60)) {
    const row = document.createElement('div');
    row.className = 'matrix-row';

    const label = document.createElement('span');
    label.className = `matrix-host${blockedSet.has(tpHost) ? ' is-blocked' : ''}`;
    label.textContent = tpHost;
    label.title = tpHost;

    const currentMode = siteMatrix?.[tpHost] || 'neutral';
    const seg = document.createElement('div');
    seg.className = 'matrix-seg';

    for (const [modeVal, shortLabel] of [['block', 'Block'], ['neutral', 'Def'], ['allow', 'Allow']]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'matrix-btn';
      btn.textContent = shortLabel;
      btn.disabled = disabled;
      if (currentMode === modeVal) {
        btn.classList.add(`is-${modeVal}-active`);
      }
      btn.addEventListener('click', async () => {
        if (!siteHost) return;
        btn.disabled = true;
        try {
          const res = await sendMessage({
            type: 'SET_HOST_MATRIX_RULE',
            hostname: siteHost,
            targetHost: tpHost,
            mode: modeVal,
          });
          if (res?.ok) {
            reloadBanner.hidden = false;
          }
        } finally {
          await refresh();
        }
      });
      seg.appendChild(btn);
    }

    row.append(label, seg);
    hostMatrixListEl.appendChild(row);
  }
}

async function collectLoadedThirdPartyHosts(activeTab) {
  if (!activeTab?.tabId || !activeTab?.hostname || !chrome.scripting?.executeScript) return;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: activeTab.tabId },
      func: () => {
        const hosts = new Set();
        try {
          for (const entry of performance.getEntriesByType('resource')) {
            try {
              const h = new URL(entry.name).hostname.toLowerCase();
              if (h) hosts.add(h);
            } catch {}
          }
        } catch {}
        return [...hosts];
      },
    });
    const raw = results?.[0]?.result;
    if (Array.isArray(raw)) {
      loadedThirdPartyHosts = raw.filter((h) => h && h !== activeTab.hostname);
      if (currentState) renderHostMatrix(currentState);
    }
  } catch {
    // Protected or non-scriptable tab
  }
}

function renderState(state) {
  currentState = state;
  const { settings, activeTab, siteAllowlisted, siteSessionPaused, blockedCount, recentMatches, meta, sitePolicy, capabilities } = state;

  globalToggle.checked = settings.enabledGlobal;

  if (platformBadgeEl && capabilities) {
    platformBadgeEl.textContent = capabilities.dnrDebugFeedback
      ? 'DEV'
      : (capabilities.platform === 'firefox' ? 'FF MV3' : 'MV3');
  }

  if (meta?.totalRules) {
    totalRulesMeta.textContent = `${meta.totalRules.toLocaleString()} DNR rules${meta.compactMode ? ' (compact)' : ''}`;
  } else {
    totalRulesMeta.textContent = capabilities?.platformLabel || 'MV3 Engine active';
  }

  for (const toggle of rulesetToggles) {
    const key = toggle.dataset.ruleset;
    toggle.checked = Boolean(settings.enabledRulesets[key]);
    toggle.disabled = !settings.enabledGlobal;
  }

  const isWebPage = Boolean(activeTab?.hostname);
  const effectivelyPaused = Boolean(siteAllowlisted || siteSessionPaused);
  siteHostname.textContent = isWebPage ? activeTab.hostname : 'System / Special Tab';
  sessionToggleBtn.disabled = !isWebPage || !settings.enabledGlobal || siteAllowlisted;
  siteToggleBtn.disabled = !isWebPage || !settings.enabledGlobal;
  zapperBtn.disabled = !isWebPage;
  pickerBtn.disabled = !isWebPage || !settings.enabledGlobal || effectivelyPaused;

  const policyDisabled = !isWebPage || !settings.enabledGlobal || effectivelyPaused;
  for (const btn of policyButtons) {
    const key = btn.dataset.policy;
    const unsupportedJs = key === 'blockJavascript' && capabilities && capabilities.jsSiteBlocking === false;
    btn.hidden = Boolean(unsupportedJs);
    const isActive = Boolean(sitePolicy?.[key]);
    btn.disabled = policyDisabled || unsupportedJs;
    if (unsupportedJs && capabilities.jsSiteBlockingNote) {
      btn.title = capabilities.jsSiteBlockingNote;
    }
    btn.classList.toggle('is-active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  }

  if (!isWebPage) {
    sessionToggleBtn.textContent = 'Pause once';
    sessionToggleBtn.classList.remove('is-session-paused');
    siteToggleBtn.textContent = 'Unavailable';
    siteToggleBtn.classList.remove('is-paused');
  } else {
    sessionToggleBtn.textContent = siteSessionPaused ? 'Resume session' : 'Pause once';
    sessionToggleBtn.classList.toggle('is-session-paused', Boolean(siteSessionPaused));
    if (siteAllowlisted) {
      siteToggleBtn.textContent = 'Resume on site';
      siteToggleBtn.classList.add('is-paused');
    } else {
      siteToggleBtn.textContent = 'Pause on site';
      siteToggleBtn.classList.remove('is-paused');
    }
  }

  blockedCountEl.textContent = String(blockedCount ?? 0);
  if (state.stats) {
    const synced = writeLocalLifetimeStats(state.stats);
    lifetimeCountEl.textContent = (synced.totalBlocked ?? 0).toLocaleString();
  }
  renderMatchedLogs(recentMatches ?? [], capabilities);
  renderHostMatrix(state);
}

async function refresh() {
  const res = await sendMessage({ type: 'GET_POPUP_STATE' });
  if (res?.ok) {
    renderState(res);
    if (loadedThirdPartyHosts.length === 0 && res.activeTab?.tabId) {
      void collectLoadedThirdPartyHosts(res.activeTab);
    }
  }
}

globalToggle.addEventListener('change', async () => {
  await sendMessage({ type: 'TOGGLE_GLOBAL', enabled: globalToggle.checked });
  reloadBanner.hidden = false;
  await refresh();
});

for (const toggle of rulesetToggles) {
  toggle.addEventListener('change', async () => {
    await sendMessage({
      type: 'TOGGLE_RULESET',
      ruleset: toggle.dataset.ruleset,
      enabled: toggle.checked,
    });
    reloadBanner.hidden = false;
    await refresh();
  });
}

sessionToggleBtn.addEventListener('click', async () => {
  if (!currentState?.activeTab?.hostname) return;
  await sendMessage({
    type: 'TOGGLE_SESSION_ALLOWLIST',
    hostname: currentState.activeTab.hostname,
  });
  reloadBanner.hidden = false;
  await refresh();
});

siteToggleBtn.addEventListener('click', async () => {
  if (!currentState?.activeTab?.hostname) return;
  await sendMessage({
    type: 'TOGGLE_SITE_ALLOWLIST',
    hostname: currentState.activeTab.hostname,
  });
  reloadBanner.hidden = false;
  await refresh();
});

reloadTabBtn.addEventListener('click', async () => {
  if (currentState?.activeTab?.tabId != null) {
    await chrome.tabs.reload(currentState.activeTab.tabId);
    window.close();
  }
});

zapperBtn.addEventListener('click', async () => {
  if (currentState?.activeTab?.tabId == null) return;
  await chrome.scripting.executeScript({
    target: { tabId: currentState.activeTab.tabId },
    files: ['src/content/zapper.js'],
  });
  window.close();
});

pickerBtn.addEventListener('click', async () => {
  if (currentState?.activeTab?.tabId == null) return;
  await chrome.scripting.executeScript({
    target: { tabId: currentState.activeTab.tabId },
    files: ['src/content/picker.js'],
  });
  window.close();
});

openDashboardLoggerLink.addEventListener('click', (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html#logger') });
});

for (const btn of policyButtons) {
  btn.addEventListener('click', async () => {
    const hostname = currentState?.activeTab?.hostname;
    const policyKey = btn.dataset.policy;
    if (!hostname || !policyKey) return;
    btn.disabled = true;
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'TOGGLE_SITE_POLICY',
        hostname,
        policyKey,
      });
      if (res?.ok) {
        reloadBanner.hidden = false;
      }
    } finally {
      await refresh();
    }
  });
}

optionsBtn.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

void refresh();
