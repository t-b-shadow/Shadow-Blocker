const streamStatus = document.getElementById('stream-status');
const toastPill = document.getElementById('toast-pill');
const toggleStreamBtn = document.getElementById('toggle-stream-btn');
const clearLogBtn = document.getElementById('clear-log-btn');
const openOptionsBtn = document.getElementById('open-options-btn');
const tabFilter = document.getElementById('tab-filter');
const searchInput = document.getElementById('search-input');
const entryCount = document.getElementById('entry-count');
const rulesetChips = [...document.querySelectorAll('.chip[data-ruleset]')];
const logTbody = document.getElementById('log-tbody');

let allEntries = [];
let streamPaused = false;
let activeRuleset = 'all';
let toastTimer = null;
let port = null;

function flashToast(text) {
  toastPill.textContent = text;
  toastPill.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastPill.hidden = true;
  }, 2200);
}

function formatTime(ts) {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function syncTabDropdown() {
  const selected = tabFilter.value;
  const knownTabs = new Map();
  for (const entry of allEntries) {
    if (entry.tabId >= 0 && !knownTabs.has(String(entry.tabId))) {
      knownTabs.set(String(entry.tabId), entry.tabHost || `Tab ${entry.tabId}`);
    }
  }

  tabFilter.textContent = '';
  const allOpt = document.createElement('option');
  allOpt.value = 'all';
  allOpt.textContent = 'All Tabs';
  tabFilter.appendChild(allOpt);

  for (const [id, label] of knownTabs.entries()) {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = `${label} (#${id})`;
    tabFilter.appendChild(opt);
  }

  tabFilter.value = knownTabs.has(selected) ? selected : 'all';
}

function matchesFilters(entry) {
  if (tabFilter.value !== 'all' && String(entry.tabId) !== tabFilter.value) {
    return false;
  }
  if (activeRuleset !== 'all' && entry.rulesetId !== activeRuleset) {
    return false;
  }
  const q = searchInput.value.trim().toLowerCase();
  if (q) {
    const hay = `${entry.url} ${entry.tabHost} ${entry.type} ${entry.rulesetId} ${entry.ruleId}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

async function addQuickRule(ruleText) {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'ADD_CUSTOM_NETWORK_RULE', rule: ruleText });
    if (!res?.ok) throw new Error(res?.error || 'Failed to add rule');
    flashToast(`Saved ${ruleText}`);
  } catch (err) {
    flashToast(err.message);
  }
}

function renderTable() {
  const filtered = allEntries.filter(matchesFilters);
  entryCount.textContent = `${filtered.length} entr${filtered.length === 1 ? 'y' : 'ies'}`;
  logTbody.textContent = '';

  if (filtered.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.className = 'empty-cell';
    td.textContent = allEntries.length === 0
      ? 'Waiting for matched requests... Browse in another tab to see live events.'
      : 'No entries match your active filters.';
    tr.appendChild(td);
    logTbody.appendChild(tr);
    return;
  }

  for (const entry of filtered.slice(0, 250)) {
    const tr = document.createElement('tr');

    const tdTime = document.createElement('td');
    tdTime.className = 'col-time';
    tdTime.textContent = formatTime(entry.timestamp);

    const tdTab = document.createElement('td');
    tdTab.className = 'col-tab';
    tdTab.textContent = entry.tabHost || `Tab ${entry.tabId}`;
    tdTab.title = entry.tabHost || '';

    const tdType = document.createElement('td');
    tdType.className = 'col-type';
    tdType.textContent = entry.type || 'request';

    const tdRule = document.createElement('td');
    tdRule.className = 'col-rule';
    const badge = document.createElement('span');
    badge.className = `tag tag-${entry.rulesetId}`;
    badge.textContent = `${entry.rulesetId}${entry.ruleId ? ` #${entry.ruleId}` : ''}`;
    tdRule.appendChild(badge);

    const tdUrl = document.createElement('td');
    tdUrl.className = 'col-url';
    tdUrl.textContent = entry.url;
    tdUrl.title = entry.url;

    const tdActions = document.createElement('td');
    tdActions.className = 'col-actions';
    if (entry.requestHost) {
      const blockBtn = document.createElement('button');
      blockBtn.className = 'btn-mini btn-block';
      blockBtn.textContent = 'Block';
      blockBtn.title = `Add ||${entry.requestHost}^`;
      blockBtn.addEventListener('click', () => {
        void addQuickRule(`||${entry.requestHost}^`);
      });

      const allowBtn = document.createElement('button');
      allowBtn.className = 'btn-mini btn-allow';
      allowBtn.textContent = 'Allow';
      allowBtn.title = `Add @@||${entry.requestHost}^`;
      allowBtn.addEventListener('click', () => {
        void addQuickRule(`@@||${entry.requestHost}^`);
      });

      tdActions.append(blockBtn, allowBtn);
    }

    tr.append(tdTime, tdTab, tdType, tdRule, tdUrl, tdActions);
    logTbody.appendChild(tr);
  }
}

function connectStream() {
  port = chrome.runtime.connect({ name: 'shadow-logger' });
  port.onMessage.addListener((msg) => {
    if (msg?.type === 'INIT_SNAPSHOT') {
      allEntries = Array.isArray(msg.entries) ? msg.entries : [];
      syncTabDropdown();
      renderTable();
    } else if (msg?.type === 'NEW_LOG' && !streamPaused && msg.entry) {
      allEntries.unshift(msg.entry);
      if (allEntries.length > 400) allEntries.length = 400;
      syncTabDropdown();
      renderTable();
    } else if (msg?.type === 'LOGS_CLEARED') {
      allEntries = [];
      syncTabDropdown();
      renderTable();
    }
  });
  port.onDisconnect.addListener(() => {
    setTimeout(connectStream, 1000);
  });
}

toggleStreamBtn.addEventListener('click', () => {
  streamPaused = !streamPaused;
  streamStatus.textContent = streamPaused ? 'Paused' : 'Live';
  streamStatus.classList.toggle('is-paused', streamPaused);
  toggleStreamBtn.textContent = streamPaused ? 'Resume Stream' : 'Pause Stream';
});

clearLogBtn.addEventListener('click', async () => {
  allEntries = [];
  renderTable();
  try {
    await chrome.runtime.sendMessage({ type: 'CLEAR_GLOBAL_LOGS' });
  } catch {
    // Ignore
  }
});

openOptionsBtn.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

tabFilter.addEventListener('change', renderTable);
searchInput.addEventListener('input', renderTable);

for (const chip of rulesetChips) {
  chip.addEventListener('click', () => {
    activeRuleset = chip.dataset.ruleset;
    for (const c of rulesetChips) {
      c.classList.toggle('is-active', c === chip);
    }
    renderTable();
  });
}

connectStream();
