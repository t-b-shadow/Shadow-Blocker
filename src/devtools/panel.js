const inspectedHostEl = document.getElementById('inspected-host');
const statePillEl = document.getElementById('state-pill');
const auditSummaryEl = document.getElementById('audit-summary');
const refreshAuditBtn = document.getElementById('refresh-audit-btn');
const devtoolsPickBtn = document.getElementById('devtools-pick-btn');
const openFullLoggerBtn = document.getElementById('open-full-logger-btn');
const filterChips = [...document.querySelectorAll('.chip[data-kind]')];
const devtoolsSearch = document.getElementById('devtools-search');
const dtToastEl = document.getElementById('dt-toast');
const auditTbody = document.getElementById('audit-tbody');

let activeKind = 'all';
let combinedRows = [];
let currentHostname = '';
let toastTimer = null;

function flashToast(text) {
  dtToastEl.textContent = text;
  dtToastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    dtToastEl.hidden = true;
  }, 2200);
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

function renderRows() {
  const query = devtoolsSearch.value.trim().toLowerCase();
  const visible = combinedRows.filter((row) => {
    if (activeKind !== 'all' && row.kind !== activeKind) return false;
    if (!query) return true;
    return `${row.kind} ${row.detail} ${row.target} ${row.ruleLabel}`.toLowerCase().includes(query);
  });

  auditSummaryEl.textContent = `${visible.length} item${visible.length === 1 ? '' : 's'} shown`;
  auditTbody.textContent = '';

  if (visible.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 5;
    td.className = 'empty';
    td.textContent = 'No blocked requests or matched cosmetic rules recorded on this page yet.';
    tr.appendChild(td);
    auditTbody.appendChild(tr);
    return;
  }

  for (const row of visible) {
    const tr = document.createElement('tr');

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

    tr.append(tdLayer, tdDetail, tdTarget, tdRule, tdAct);
    auditTbody.appendChild(tr);
  }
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

  const netRows = (res.entries || []).map((entry) => {
    let host = '';
    try {
      host = new URL(entry.url).hostname;
    } catch {
      host = '';
    }
    return {
      kind: entry.rulesetId === 'popups' ? 'popups' : 'network',
      detail: entry.type || 'request',
      target: entry.url,
      ruleLabel: entry.ruleId ? `${entry.rulesetId} #${entry.ruleId}` : entry.rulesetId,
      host,
    };
  });

  const cosmeticRows = await auditCosmeticMatches(res.cosmetic);
  combinedRows = [...netRows, ...cosmeticRows];
  renderRows();
}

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

openFullLoggerBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('src/logger/logger.html') });
});

for (const chip of filterChips) {
  chip.addEventListener('click', () => {
    for (const c of filterChips) c.classList.remove('is-active');
    chip.classList.add('is-active');
    activeKind = chip.dataset.kind;
    renderRows();
  });
}

devtoolsSearch.addEventListener('input', renderRows);

if (chrome.devtools?.network?.onNavigated) {
  chrome.devtools.network.onNavigated.addListener(() => {
    setTimeout(() => void refreshAudit(), 300);
  });
}

void refreshAudit();
