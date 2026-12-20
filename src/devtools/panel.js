const inspectedHostEl = document.getElementById('inspected-host');
const statePillEl = document.getElementById('state-pill');
const streamStatusEl = document.getElementById('stream-status');
const auditSummaryEl = document.getElementById('audit-summary');
const toggleStreamBtn = document.getElementById('toggle-stream-btn');
const clearLogBtn = document.getElementById('clear-log-btn');
const refreshAuditBtn = document.getElementById('refresh-audit-btn');
const devtoolsPickBtn = document.getElementById('devtools-pick-btn');
const devtoolsOptionsBtn = document.getElementById('devtools-options-btn');
const filterChips = [...document.querySelectorAll('.chip[data-kind]')];
const scopeSelect = document.getElementById('scope-select');
const devtoolsSearch = document.getElementById('devtools-search');
const dtToastEl = document.getElementById('dt-toast');
const auditTbody = document.getElementById('audit-tbody');

let activeKind = 'all';
let streamEntries = [];
let cosmeticRows = [];
let streamPaused = false;
let currentHostname = '';
let toastTimer = null;
let port = null;

function flashToast(text) {
  dtToastEl.textContent = text;
  dtToastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    dtToastEl.hidden = true;
  }, 2200);
}

function formatTime(ts) {
  if (!ts) return 'DOM';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function evalInPage(expr) {
  return new Promise((resolve) => {
    chrome.devtools.inspectedWindow.eval(expr, (result, exceptionInfo) => {
      if (exceptionInfo) resolve(null);
      else resolve(result);
    });
  });
}

async function auditCosmeticMatches(cosmeticInfo) {
  if (!cosmeticInfo?.active) return [];
  const customSet = new Set(cosmeticInfo.customSelectors || []);
  const candidates = [
    ...new Set([
      ...(cosmeticInfo.customSelectors || []),
      ...(cosmeticInfo.selectors || []).slice(0, 400),
    ]),
  ];
  if (candidates.length === 0) return [];

  const expr = `(() => {
    const sels = ${JSON.stringify(candidates)};
    const out = [];
    for (const s of sels) {
      try {
        const count = document.querySelectorAll(s).length;
        if (count > 0) out.push({ s, count });
      } catch {}
    }
    return out;
  })()`;

  const matched = await evalInPage(expr);
  if (!Array.isArray(matched)) return [];
  return matched.map((item) => ({
    timestamp: null,
    kind: 'cosmetic',
    detail: customSet.has(item.s) ? 'custom CSS' : 'domain CSS',
    target: item.s,
    ruleLabel: `${item.count} node${item.count === 1 ? '' : 's'} hidden`,
    isCustom: customSet.has(item.s),
  }));
}

async function sendAction(message, successToast) {
  try {
    const res = await chrome.runtime.sendMessage(message);
    if (!res?.ok) throw new Error(res?.error || 'Action failed');
    flashToast(successToast);
    await refreshAudit();
  } catch (err) {
    flashToast(err.message);
  }
}

function makeActionBtn(label, extraClass, onClick) {
  const btn = document.createElement('button');
  btn.className = `btn btn-xs ${extraClass}`;
  btn.textContent = label;
  btn.addEventListener('click', onClick);
  return btn;
}

function mapStreamEntry(entry) {
  let host = entry.requestHost || '';
  if (!host && entry.url) {
    try {
      host = new URL(entry.url).hostname;
    } catch {
      host = '';
    }
  }
  const tabLabel = entry.tabHost || (entry.tabId >= 0 ? `Tab ${entry.tabId}` : 'background');
  return {
    timestamp: entry.timestamp || Date.now(),
    tabId: entry.tabId,
    kind: entry.rulesetId === 'popups' ? 'popups' : 'network',
    detail: `${tabLabel} · ${entry.type || 'request'}`,
    target: entry.url,
    ruleLabel: entry.ruleId ? `${entry.rulesetId} #${entry.ruleId}` : entry.rulesetId,
    host,
  };
}

function renderRows() {
  const inspectedTabId = chrome.devtools.inspectedWindow.tabId;
  const scope = scopeSelect.value;
  const query = devtoolsSearch.value.trim().toLowerCase();

  const netRows = streamEntries
    .filter((entry) => scope === 'all' || entry.tabId === inspectedTabId)
    .map(mapStreamEntry);

  const combined = [...netRows, ...cosmeticRows];
  const visible = combined.filter((row) => {
    if (activeKind !== 'all' && row.kind !== activeKind) return false;
    if (!query) return true;
    return `${row.kind} ${row.detail} ${row.target} ${row.ruleLabel}`.toLowerCase().includes(query);
  });

  auditSummaryEl.textContent = `${visible.length} item${visible.length === 1 ? '' : 's'}`;
  auditTbody.textContent = '';

  if (visible.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.className = 'empty';
    td.textContent = 'No live requests or matched cosmetic rules recorded yet.';
    tr.appendChild(td);
    auditTbody.appendChild(tr);
    return;
  }

  for (const row of visible.slice(0, 300)) {
    const tr = document.createElement('tr');

    const tdTime = document.createElement('td');
    tdTime.className = 'cell-time';
    tdTime.textContent = formatTime(row.timestamp);

    const tdLayer = document.createElement('td');
    const pill = document.createElement('span');
    pill.className = `layer-pill layer-${row.kind}`;
    pill.textContent = row.kind;
    tdLayer.appendChild(pill);

    const tdDetail = document.createElement('td');
    tdDetail.textContent = row.detail;

    const tdTarget = document.createElement('td');
    tdTarget.className = 'cell-target';
    tdTarget.textContent = row.target;

    const tdRule = document.createElement('td');
    tdRule.className = 'mono';
    tdRule.textContent = row.ruleLabel;

    const tdAct = document.createElement('td');
    if (row.kind === 'cosmetic') {
      if (row.isCustom && currentHostname) {
        tdAct.appendChild(makeActionBtn('Delete Rule', 'btn-block', () => {
          void sendAction(
            { type: 'REMOVE_CUSTOM_COSMETIC_RULE', hostname: currentHostname, selector: row.target },
            'Removed custom CSS rule',
          );
        }));
      } else {
        tdAct.textContent = 'Built-in';
      }
    } else if (row.host) {
      tdAct.append(
        makeActionBtn('Allow', 'btn-allow', () => {
          void sendAction(
            { type: 'ADD_CUSTOM_NETWORK_RULE', rule: `@@||${row.host}^` },
            `Added @@||${row.host}^`,
          );
        }),
        makeActionBtn('Block', 'btn-block', () => {
          void sendAction(
            { type: 'ADD_CUSTOM_NETWORK_RULE', rule: `||${row.host}^` },
            `Added ||${row.host}^`,
          );
        }),
      );
    } else {
      tdAct.textContent = '—';
    }

    tr.append(tdTime, tdLayer, tdDetail, tdTarget, tdRule, tdAct);
    auditTbody.appendChild(tr);
  }
}

function connectStream() {
  port = chrome.runtime.connect({ name: 'shadow-logger' });
  port.onMessage.addListener((msg) => {
    if (msg?.type === 'INIT_SNAPSHOT') {
      streamEntries = Array.isArray(msg.entries) ? msg.entries : [];
      renderRows();
    } else if (msg?.type === 'NEW_LOG' && !streamPaused && msg.entry) {
      streamEntries.unshift(msg.entry);
      if (streamEntries.length > 400) streamEntries.length = 400;
      renderRows();
    } else if (msg?.type === 'LOGS_CLEARED') {
      streamEntries = [];
      renderRows();
    }
  });
  port.onDisconnect.addListener(() => {
    setTimeout(connectStream, 1000);
  });
}

async function refreshAudit() {
  const tabId = chrome.devtools.inspectedWindow.tabId;
  const pageHost = await evalInPage('location.hostname');
  currentHostname = typeof pageHost === 'string' ? pageHost : '';

  const res = await chrome.runtime.sendMessage({
    type: 'GET_TAB_INSPECTOR_DATA',
    tabId,
    hostname: currentHostname,
  });
  if (!res?.ok) {
    statePillEl.textContent = 'Unavailable';
    return;
  }

  inspectedHostEl.textContent = res.hostname || 'Non-HTTP Tab';
  statePillEl.classList.remove('is-paused');
  if (!res.enabledGlobal) {
    statePillEl.textContent = 'Global Paused';
    statePillEl.classList.add('is-paused');
  } else if (res.siteAllowlisted) {
    statePillEl.textContent = 'Site Paused';
    statePillEl.classList.add('is-paused');
  } else if (res.siteSessionPaused) {
    statePillEl.textContent = 'Session Paused';
    statePillEl.classList.add('is-paused');
  } else {
    statePillEl.textContent = 'Shields Active';
  }

  if (res.capabilities && !res.capabilities.dnrDebugFeedback && !streamPaused && streamStatusEl) {
    streamStatusEl.textContent = 'Cosmetic + Popup';
    streamStatusEl.title = res.capabilities.dnrFeedbackNote || 'Live DNR network logs require Chrome Developer Mode.';
  }

  cosmeticRows = await auditCosmeticMatches(res.cosmetic);
  renderRows();
}

toggleStreamBtn.addEventListener('click', () => {
  streamPaused = !streamPaused;
  streamStatusEl.textContent = streamPaused ? 'Paused' : 'Live';
  streamStatusEl.classList.toggle('is-paused', streamPaused);
  toggleStreamBtn.textContent = streamPaused ? 'Resume Stream' : 'Pause Stream';
});

clearLogBtn.addEventListener('click', async () => {
  streamEntries = [];
  renderRows();
  try {
    await chrome.runtime.sendMessage({ type: 'CLEAR_GLOBAL_LOGS' });
  } catch {
    // Ignore
  }
});

refreshAuditBtn.addEventListener('click', () => {
  void refreshAudit();
});

devtoolsPickBtn.addEventListener('click', async () => {
  const tabId = chrome.devtools.inspectedWindow.tabId;
  if (typeof tabId !== 'number') return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['src/content/picker.js'],
    });
    flashToast('Element Picker launched on inspected tab');
  } catch (err) {
    flashToast(err.message);
  }
});

devtoolsOptionsBtn.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

for (const chip of filterChips) {
  chip.addEventListener('click', () => {
    for (const c of filterChips) c.classList.remove('is-active');
    chip.classList.add('is-active');
    activeKind = chip.dataset.kind;
    renderRows();
  });
}

scopeSelect.addEventListener('change', renderRows);
devtoolsSearch.addEventListener('input', renderRows);

if (chrome.devtools?.network?.onNavigated) {
  chrome.devtools.network.onNavigated.addListener(() => {
    setTimeout(() => void refreshAudit(), 300);
  });
}

connectStream();
void refreshAudit();
