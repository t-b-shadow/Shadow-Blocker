import {
  readLocalLifetimeStats,
  writeLocalLifetimeStats,
} from '../background/lifetime-store.js';

const globalToggle = document.getElementById('global-toggle');
const totalRulesMeta = document.getElementById('total-rules-meta');
const siteHostname = document.getElementById('site-hostname');
const siteToggleBtn = document.getElementById('site-toggle-btn');
const blockedCountEl = document.getElementById('blocked-count');
const lifetimeCountEl = document.getElementById('lifetime-count');
const zapperBtn = document.getElementById('zapper-btn');
const pickerBtn = document.getElementById('picker-btn');
const reloadBanner = document.getElementById('reload-banner');
const reloadTabBtn = document.getElementById('reload-tab-btn');
const logCountEl = document.getElementById('log-count');
const logListEl = document.getElementById('log-list');
const loggerBtn = document.getElementById('logger-btn');
const optionsBtn = document.getElementById('options-btn');
const rulesetToggles = [...document.querySelectorAll('input[data-ruleset]')];

let currentState = null;

// Instant hydration from window.localStorage before async worker roundtrip
const cachedStats = readLocalLifetimeStats();
lifetimeCountEl.textContent = (cachedStats.totalBlocked ?? 0).toLocaleString();

function sendMessage(payload) {
  return chrome.runtime.sendMessage(payload);
}

function renderMatchedLogs(matches) {
  logCountEl.textContent = String(matches.length);
  logListEl.textContent = '';

  if (matches.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-note';
    empty.textContent = 'No requests matched on this tab yet.';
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

function renderState(state) {
  currentState = state;
  const { settings, activeTab, siteAllowlisted, blockedCount, recentMatches, meta } = state;

  globalToggle.checked = settings.enabledGlobal;

  if (meta?.totalRules) {
    totalRulesMeta.textContent = `${meta.totalRules.toLocaleString()} DNR rules active`;
  } else {
    totalRulesMeta.textContent = 'Developer Mode active';
  }

  for (const toggle of rulesetToggles) {
    const key = toggle.dataset.ruleset;
    toggle.checked = Boolean(settings.enabledRulesets[key]);
    toggle.disabled = !settings.enabledGlobal;
  }

  const isWebPage = Boolean(activeTab?.hostname);
  siteHostname.textContent = isWebPage ? activeTab.hostname : 'System / Special Tab';
  siteToggleBtn.disabled = !isWebPage || !settings.enabledGlobal;
  zapperBtn.disabled = !isWebPage;
  pickerBtn.disabled = !isWebPage || !settings.enabledGlobal || siteAllowlisted;

  if (!isWebPage) {
    siteToggleBtn.textContent = 'Unavailable';
    siteToggleBtn.classList.remove('is-paused');
  } else if (siteAllowlisted) {
    siteToggleBtn.textContent = 'Resume on site';
    siteToggleBtn.classList.add('is-paused');
  } else {
    siteToggleBtn.textContent = 'Pause on site';
    siteToggleBtn.classList.remove('is-paused');
  }

  blockedCountEl.textContent = String(blockedCount ?? 0);
  if (state.stats) {
    const synced = writeLocalLifetimeStats(state.stats);
    lifetimeCountEl.textContent = (synced.totalBlocked ?? 0).toLocaleString();
  }
  renderMatchedLogs(recentMatches ?? []);
}

async function refresh() {
  const res = await sendMessage({ type: 'GET_POPUP_STATE' });
  if (res?.ok) {
    renderState(res);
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

loggerBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('src/logger/logger.html') });
});

optionsBtn.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

void refresh();
