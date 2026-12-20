import { parseCustomNetworkRule } from '../background/dynamic-rules.js';
import { parseProceduralSelector } from '../background/procedural-parser.js';
import {
  DEFAULT_FEATURES,
  getLocalDateKey,
  normalizeDomain,
} from '../background/storage.js';
import {
  REGIONAL_PRESETS,
  recommendRegionalPreset,
} from '../background/regional-lists.js';
import {
  clearLocalLifetimeStats,
  readLocalLifetimeStats,
  writeLocalLifetimeStats,
} from '../background/lifetime-store.js';

const TAB_TITLES = {
  overview: {
    title: 'Overview & Shields',
    subtitle: 'Real-time protection switches, privacy shields, and blocked traffic analytics.',
  },
  lists: {
    title: 'Filter Lists & Subscriptions',
    subtitle: 'Inspect pre-compiled MV3 rulesets and subscribe to live external filter lists.',
  },
  rules: {
    title: 'Allowlist & Custom Rules',
    subtitle: 'Manage paused sites, custom network blocks/allows, and per-domain cosmetic CSS rules.',
  },
  logger: {
    title: 'Live Logger',
    subtitle: 'Latest 20 blocked requests and popups across tabs, plus Chrome DevTools full-stream guide.',
  },
  diagnostics: {
    title: 'Diagnostics & Backup',
    subtitle: 'Chrome MV3 quota usage, URL match testing, Chrome Sync, and JSON configuration backup/restore.',
  },
};

const navButtons = [...document.querySelectorAll('.nav-btn[data-tab]')];
const tabPanels = [...document.querySelectorAll('.tab-panel[data-panel]')];
const pageTitle = document.getElementById('page-title');
const pageSubtitle = document.getElementById('page-subtitle');
const saveStatus = document.getElementById('save-status');

const globalToggle = document.getElementById('opt-global-toggle');
const globalDot = document.getElementById('global-dot');
const globalStatusLabel = document.getElementById('global-status-label');
const sidebarRuleTotal = document.getElementById('sidebar-rule-total');

const kpiTotalBlocked = document.getElementById('kpi-total-blocked');
const kpiTodayBlocked = document.getElementById('kpi-today-blocked');
const kpiSevenDays = document.getElementById('kpi-seven-days');
const kpiStaticRules = document.getElementById('kpi-static-rules');
const kpiStaticSets = document.getElementById('kpi-static-sets');
const kpiDynamicRules = document.getElementById('kpi-dynamic-rules');
const kpiAllowlistCount = document.getElementById('kpi-allowlist-count');
const localStorageBadge = document.getElementById('localstorage-badge');
const chartPeakLabel = document.getElementById('chart-peak-label');
const dailyChart = document.getElementById('daily-chart');
const resetStatsBtn = document.getElementById('reset-stats-btn');

const rulesetToggles = [...document.querySelectorAll('input[data-ruleset]')];
const featureToggles = [...document.querySelectorAll('input[data-feature]')];
const statsBreakdown = document.getElementById('stats-breakdown');
const topDomainsList = document.getElementById('top-domains-list');
const dashboardLogCount = document.getElementById('dashboard-log-count');
const loggerSearch = document.getElementById('logger-search');
const loggerClearBtn = document.getElementById('logger-clear-btn');
const showFullLoggerLink = document.getElementById('show-full-logger-link');
const dashboardLogTbody = document.getElementById('dashboard-log-tbody');

const metaGeneratedAt = document.getElementById('meta-generated-at');
const builtinListsGrid = document.getElementById('builtin-lists-grid');
const subNameInput = document.getElementById('sub-name-input');
const subUrlInput = document.getElementById('sub-url-input');
const subAddBtn = document.getElementById('sub-add-btn');
const refreshAllSubsBtn = document.getElementById('refresh-all-subs-btn');
const subscriptionsList = document.getElementById('subscriptions-list');
const presetButtons = [...document.querySelectorAll('.chip-btn[data-preset-url]')];

const allowlistInput = document.getElementById('allowlist-input');
const allowlistAddBtn = document.getElementById('allowlist-add-btn');
const allowlistClearBtn = document.getElementById('allowlist-clear-btn');
const allowlistSearch = document.getElementById('allowlist-search');
const allowlistItems = document.getElementById('allowlist-items');

const customNetworkText = document.getElementById('custom-network-text');
const networkValidationPill = document.getElementById('network-validation-pill');
const saveNetworkBtn = document.getElementById('save-network-btn');

const cosmeticSearch = document.getElementById('cosmetic-search');
const cosmeticDomainInput = document.getElementById('cosmetic-domain-input');
const cosmeticSelectorInput = document.getElementById('cosmetic-selector-input');
const cosmeticAddBtn = document.getElementById('cosmetic-add-btn');
const cosmeticList = document.getElementById('cosmetic-list');

const quotasGrid = document.getElementById('quotas-grid');
const testUrlInput = document.getElementById('test-url');
const testTypeSelect = document.getElementById('test-type');
const testInitiatorInput = document.getElementById('test-initiator');
const testRunBtn = document.getElementById('test-run-btn');
const testOutput = document.getElementById('test-output');

const exportBackupBtn = document.getElementById('export-backup-btn');
const importBackupInput = document.getElementById('import-backup-input');
const resetAllBtn = document.getElementById('reset-all-btn');

let currentState = null;
let activeTab = 'overview';
let dashboardLogs = [];
let toastTimer = null;
let resetArmed = false;
let resetArmTimer = null;

function formatLogTime(ts) {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function renderDashboardLogs(entries) {
  if (!dashboardLogTbody || !dashboardLogCount) return;
  const rawLatest = Array.isArray(entries) ? entries.slice(0, 20) : [];
  const query = loggerSearch ? loggerSearch.value.trim().toLowerCase() : '';
  const latest = query
    ? rawLatest.filter((e) => `${e.tabHost || ''} ${e.type || ''} ${e.rulesetId || ''} ${e.url || ''}`.toLowerCase().includes(query))
    : rawLatest;

  dashboardLogCount.textContent = `Latest ${rawLatest.length} / 20`;
  dashboardLogTbody.textContent = '';

  if (latest.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 5;
    td.className = 'muted';
    td.textContent = rawLatest.length === 0
      ? 'Waiting for matched requests... Browse a tab or open DevTools (F12) for the full stream.'
      : 'No entries among the latest 20 match your search.';
    tr.appendChild(td);
    dashboardLogTbody.appendChild(tr);
    return;
  }

  for (const entry of latest) {
    const tr = document.createElement('tr');

    const tdTime = document.createElement('td');
    tdTime.className = 'dash-log-time';
    tdTime.textContent = formatLogTime(entry.timestamp || Date.now());

    const tdHost = document.createElement('td');
    tdHost.className = 'mono';
    tdHost.textContent = entry.tabHost || (entry.tabId >= 0 ? `Tab ${entry.tabId}` : 'background');

    const tdType = document.createElement('td');
    tdType.textContent = entry.type || 'request';

    const tdRule = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = `dash-log-rule is-${entry.rulesetId || 'dynamic'}`;
    badge.textContent = `${entry.rulesetId || 'dynamic'}${entry.ruleId ? ` #${entry.ruleId}` : ''}`;
    tdRule.appendChild(badge);

    const tdUrl = document.createElement('td');
    tdUrl.className = 'dash-log-url';
    tdUrl.textContent = entry.url || '';
    tdUrl.title = entry.url || '';

    tr.append(tdTime, tdHost, tdType, tdRule, tdUrl);
    dashboardLogTbody.appendChild(tr);
  }
}

function connectDashboardLogger() {
  if (!chrome.runtime?.connect) return;
  const port = chrome.runtime.connect({ name: 'shadow-logger' });
  port.onMessage.addListener((msg) => {
    if (msg?.type === 'INIT_SNAPSHOT') {
      dashboardLogs = Array.isArray(msg.entries) ? msg.entries.slice(0, 20) : [];
      renderDashboardLogs(dashboardLogs);
    } else if (msg?.type === 'NEW_LOG' && msg.entry) {
      dashboardLogs = [msg.entry, ...dashboardLogs].slice(0, 20);
      renderDashboardLogs(dashboardLogs);
    } else if (msg?.type === 'LOGS_CLEARED') {
      dashboardLogs = [];
      renderDashboardLogs(dashboardLogs);
    }
  });
  port.onDisconnect.addListener(() => {
    setTimeout(connectDashboardLogger, 1500);
  });
}

function flashToast(text = 'Saved', isError = false) {
  saveStatus.textContent = text;
  saveStatus.classList.toggle('is-error', isError);
  saveStatus.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    saveStatus.hidden = true;
  }, 2400);
}

async function sendMessage(payload) {
  const res = await chrome.runtime.sendMessage(payload);
  if (!res?.ok) {
    throw new Error(res?.error || 'Request failed');
  }
  return res;
}

function switchTab(tabId) {
  const target = TAB_TITLES[tabId] ? tabId : 'overview';
  activeTab = target;
  for (const btn of navButtons) {
    btn.classList.toggle('is-active', btn.dataset.tab === target);
  }
  for (const panel of tabPanels) {
    panel.hidden = panel.dataset.panel !== target;
  }
  const meta = TAB_TITLES[target];
  pageTitle.textContent = meta.title;
  pageSubtitle.textContent = meta.subtitle;
  if (location.hash !== `#${target}`) {
    history.replaceState(null, '', `#${target}`);
  }
}

function makeBarRow(label, valueText, pct) {
  const row = document.createElement('div');
  row.className = 'bar-row';

  const meta = document.createElement('div');
  meta.className = 'bar-meta';
  const lbl = document.createElement('span');
  lbl.textContent = label;
  const val = document.createElement('strong');
  val.textContent = valueText;
  meta.append(lbl, val);

  const track = document.createElement('div');
  track.className = 'bar-track';
  const fill = document.createElement('div');
  fill.className = 'bar-fill';
  fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  track.appendChild(fill);

  row.append(meta, track);
  return row;
}

function formatDateParts(dateInput) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return null;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = String(d.getFullYear()).slice(-2);
  return { dd, mm, yy };
}

function formatDateDDMMYY(dateInput) {
  const parts = formatDateParts(dateInput);
  return parts ? `${parts.dd}/${parts.mm}/${parts.yy}` : '—';
}

function formatDateDDMM(dateInput) {
  const parts = formatDateParts(dateInput);
  return parts ? `${parts.dd}/${parts.mm}` : '—';
}

function renderStatsSection(stats) {
  const syncedStats = writeLocalLifetimeStats(stats);
  const dailyHistory = syncedStats.dailyHistory ?? {};
  const todayKey = getLocalDateKey();

  const days = [];
  const baseDate = new Date();
  for (let offset = 13; offset >= 0; offset -= 1) {
    const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() - offset);
    const key = getLocalDateKey(d);
    const count = dailyHistory[key] || 0;
    const isToday = key === todayKey;
    const axisLabel = isToday ? 'Today' : formatDateDDMM(d);
    const tooltipDate = formatDateDDMMYY(d);
    days.push({ key, axisLabel, tooltipDate, count, isToday });
  }

  const todayBlocked = dailyHistory[todayKey] || 0;
  const sevenDayTotal = days.slice(-7).reduce((sum, d) => sum + d.count, 0);
  const peak = Math.max(0, ...days.map((d) => d.count));

  kpiTotalBlocked.textContent = (syncedStats.totalBlocked ?? 0).toLocaleString();
  kpiTodayBlocked.textContent = todayBlocked.toLocaleString();
  kpiSevenDays.textContent = `${sevenDayTotal.toLocaleString()} in last 7 days`;
  chartPeakLabel.textContent = `Peak: ${peak.toLocaleString()} / day`;
  if (localStorageBadge) {
    localStorageBadge.textContent = 'localStorage synced';
  }

  dailyChart.textContent = '';
  const scaleMax = Math.max(1, peak);
  for (const day of days) {
    const col = document.createElement('div');
    col.className = `chart-col${day.isToday ? ' is-today' : ''}`;
    col.title = `${day.tooltipDate}${day.isToday ? ' (Today)' : ''}: ${day.count.toLocaleString()} blocked`;

    const countEl = document.createElement('div');
    countEl.className = 'chart-count';
    countEl.textContent = day.count > 0 ? day.count.toLocaleString() : '';

    const wrap = document.createElement('div');
    wrap.className = 'chart-bar-wrap';
    const bar = document.createElement('div');
    bar.className = 'chart-bar';
    bar.style.height = day.count > 0 ? `${Math.max(8, Math.round((day.count / scaleMax) * 100))}%` : '3px';
    if (day.count === 0) bar.style.opacity = '0.28';
    wrap.appendChild(bar);

    const dayEl = document.createElement('div');
    dayEl.className = 'chart-day';
    dayEl.textContent = day.axisLabel;

    col.append(countEl, wrap, dayEl);
    dailyChart.appendChild(col);
  }

  statsBreakdown.textContent = '';
  const byRuleset = syncedStats.byRuleset ?? {};
  const maxHit = Math.max(1, ...Object.values(byRuleset));
  const layerNames = {
    ads: 'Ads & Banners',
    privacy: 'Trackers & Privacy',
    annoyances: 'Cookie & Annoyances',
    security: 'Malware, Phishing & Miners',
    popups: 'Blocked Popups & Popunders',
    redirects: 'Stealth Stubs & Redirects',
    dynamic: 'Custom & Subscription Rules',
  };
  for (const [key, title] of Object.entries(layerNames)) {
    const count = byRuleset[key] || 0;
    statsBreakdown.appendChild(makeBarRow(title, count.toLocaleString(), (count / maxHit) * 100));
  }

  topDomainsList.textContent = '';
  const topEntries = Object.entries(syncedStats.topDomains ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);
  if (topEntries.length === 0) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'No blocked domain metrics recorded yet.';
    topDomainsList.appendChild(p);
  } else {
    for (const [host, hits] of topEntries) {
      const row = document.createElement('div');
      row.className = 'domain-hit-row';
      const h = document.createElement('span');
      h.className = 'mono';
      h.textContent = host;
      const c = document.createElement('strong');
      c.textContent = hits.toLocaleString();
      row.append(h, c);
      topDomainsList.appendChild(row);
    }
  }
}

function renderOverview(data) {
  const { settings, stats, meta, quotas } = data;

  globalToggle.checked = settings.enabledGlobal;
  globalDot.className = `status-dot ${settings.enabledGlobal ? 'is-active' : 'is-paused'}`;
  globalStatusLabel.textContent = settings.enabledGlobal ? 'Protection Active' : 'Protection Paused';
  const totalStatic = meta?.totalRules ?? 0;
  sidebarRuleTotal.textContent = `${(totalStatic + quotas.dynamicRulesCount).toLocaleString()} total rules`;

  kpiStaticRules.textContent = totalStatic.toLocaleString();
  kpiStaticSets.textContent = `${quotas.enabledRulesets.length} ruleset${quotas.enabledRulesets.length === 1 ? '' : 's'} enabled`;
  kpiDynamicRules.textContent = quotas.dynamicRulesCount.toLocaleString();
  kpiAllowlistCount.textContent = `${settings.allowlistedDomains.length} paused site${settings.allowlistedDomains.length === 1 ? '' : 's'}`;

  for (const toggle of rulesetToggles) {
    const key = toggle.dataset.ruleset;
    toggle.checked = Boolean(settings.enabledRulesets[key]);
    toggle.disabled = !settings.enabledGlobal;
  }

  for (const toggle of featureToggles) {
    const key = toggle.dataset.feature;
    toggle.checked = Boolean(settings.features?.[key] ?? DEFAULT_FEATURES[key]);
    toggle.disabled = !settings.enabledGlobal;
  }

  renderStatsSection(stats);
  if (dashboardLogs.length === 0 && Array.isArray(data.recentLogs)) {
    dashboardLogs = data.recentLogs.slice(0, 20);
    renderDashboardLogs(dashboardLogs);
  }
}

const regionalPresetsList = document.getElementById('regional-presets-list');
const localeRecBanner = document.getElementById('locale-rec-banner');
const localeRecText = document.getElementById('locale-rec-text');
const localeRecBtn = document.getElementById('locale-rec-btn');
let recommendedLocalePreset = null;

function renderRegionalPresets(subscriptions = []) {
  const existingUrls = new Set((subscriptions || []).map((s) => s.url));
  if (regionalPresetsList) {
    regionalPresetsList.textContent = '';
    const label = document.createElement('span');
    label.className = 'muted-xs';
    label.textContent = 'Regional lists:';
    regionalPresetsList.appendChild(label);

    for (const preset of REGIONAL_PRESETS) {
      const btn = document.createElement('button');
      btn.className = 'chip-btn';
      const added = existingUrls.has(preset.url);
      btn.textContent = added ? `✓ ${preset.name}` : `+ ${preset.name}`;
      btn.disabled = added;
      btn.title = preset.label;
      btn.addEventListener('click', () => {
        void subscribePreset(preset.name, preset.url);
      });
      regionalPresetsList.appendChild(btn);
    }
  }

  recommendedLocalePreset = recommendRegionalPreset(navigator.language, subscriptions);
  if (localeRecBanner && localeRecText && localeRecBtn) {
    if (recommendedLocalePreset) {
      localeRecBanner.hidden = false;
      localeRecText.textContent = `Detected browser locale "${navigator.language}" — add ${recommendedLocalePreset.label}?`;
      localeRecBtn.textContent = `+ Add ${recommendedLocalePreset.name}`;
    } else {
      localeRecBanner.hidden = true;
    }
  }
}

function renderListsTab(data) {
  const { meta, subscriptions } = data;

  metaGeneratedAt.textContent = meta?.generatedAt
    ? `Built ${formatDateDDMMYY(meta.generatedAt)}${meta.compactMode ? ' · Compact <30k' : ''}`
    : 'Built-in lists';

  renderRegionalPresets(subscriptions);

  builtinListsGrid.textContent = '';
  for (const [name, info] of Object.entries(meta?.rulesets ?? {})) {
    const box = document.createElement('div');
    box.className = 'builtin-box';
    const title = document.createElement('div');
    title.className = 'builtin-name';
    title.textContent = name;
    const count = document.createElement('div');
    count.className = 'builtin-count';
    count.textContent = (info.rules ?? 0).toLocaleString();
    const sub = document.createElement('div');
    sub.className = 'muted-xs';
    sub.textContent = `${info.regexRules ?? 0} regex · ${info.errors ?? 0} skipped`;
    box.append(title, count, sub);
    builtinListsGrid.appendChild(box);
  }

  subscriptionsList.textContent = '';
  if (!subscriptions || subscriptions.length === 0) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'No external filter lists subscribed yet. Add a URL or click a quick preset above.';
    subscriptionsList.appendChild(p);
    return;
  }

  for (const sub of subscriptions) {
    const card = document.createElement('div');
    card.className = 'sub-item';

    const info = document.createElement('div');
    info.className = 'sub-info';
    const title = document.createElement('div');
    title.className = 'sub-title';
    title.textContent = sub.name;
    const url = document.createElement('div');
    url.className = 'sub-url';
    url.textContent = sub.url;
    const statsLine = document.createElement('div');
    statsLine.className = 'sub-stats';
    const updatedLabel = sub.lastUpdated
      ? `${formatDateDDMMYY(sub.lastUpdated)} ${new Date(sub.lastUpdated).toLocaleTimeString()}`
      : 'Never';
    statsLine.textContent = `${sub.networkCount.toLocaleString()} network · ${sub.cosmeticCount.toLocaleString()} cosmetic · Updated ${updatedLabel}`;
    info.append(title, url, statsLine);

    if (sub.error) {
      const err = document.createElement('div');
      err.className = 'sub-error';
      err.textContent = `Error: ${sub.error}`;
      info.appendChild(err);
    }

    const actions = document.createElement('div');
    actions.className = 'sub-actions';

    const sw = document.createElement('label');
    sw.className = 'switch';
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = Boolean(sub.enabled);
    chk.addEventListener('change', async () => {
      try {
        const res = await sendMessage({ type: 'TOGGLE_SUBSCRIPTION', id: sub.id, enabled: chk.checked });
        applyPayload(res);
        flashToast(chk.checked ? 'Subscription enabled' : 'Subscription paused');
      } catch (err) {
        flashToast(err.message, true);
      }
    });
    const slider = document.createElement('span');
    slider.className = 'slider';
    sw.append(chk, slider);

    const refreshBtn = document.createElement('button');
    refreshBtn.className = 'btn btn-secondary';
    refreshBtn.textContent = 'Update';
    refreshBtn.addEventListener('click', async () => {
      refreshBtn.disabled = true;
      refreshBtn.textContent = 'Updating...';
      try {
        const res = await sendMessage({ type: 'REFRESH_SUBSCRIPTION', id: sub.id });
        applyPayload(res);
        flashToast(`Updated ${sub.name}`);
      } catch (err) {
        flashToast(err.message, true);
      } finally {
        refreshBtn.disabled = false;
        refreshBtn.textContent = 'Update';
      }
    });

    const delBtn = document.createElement('button');
    delBtn.className = 'btn btn-danger';
    delBtn.textContent = 'Remove';
    delBtn.addEventListener('click', async () => {
      try {
        const res = await sendMessage({ type: 'REMOVE_SUBSCRIPTION', id: sub.id });
        applyPayload(res);
        flashToast('Subscription removed');
      } catch (err) {
        flashToast(err.message, true);
      }
    });

    actions.append(sw, refreshBtn, delBtn);
    card.append(info, actions);
    subscriptionsList.appendChild(card);
  }
}

function updateNetworkValidationSummary() {
  const lines = customNetworkText.value.split(/\r?\n/);
  let valid = 0;
  let invalid = 0;
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('!') || trimmed.startsWith('#')) continue;
    if (parseCustomNetworkRule(trimmed)) valid += 1;
    else invalid += 1;
  }
  networkValidationPill.textContent = invalid > 0
    ? `${valid} valid · ${invalid} invalid`
    : `${valid} valid rule${valid === 1 ? '' : 's'}`;
}

function renderAllowlist(domains) {
  const filter = allowlistSearch.value.trim().toLowerCase();
  const visible = filter ? domains.filter((d) => d.includes(filter)) : domains;
  allowlistItems.textContent = '';
  allowlistClearBtn.disabled = domains.length === 0;

  if (visible.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'muted';
    empty.textContent = domains.length === 0 ? 'No domains allowlisted.' : 'No domains match filter.';
    allowlistItems.appendChild(empty);
    return;
  }

  for (const domain of visible) {
    const li = document.createElement('li');
    li.className = 'item-row';

    const span = document.createElement('span');
    span.className = 'mono';
    span.textContent = domain;

    const btn = document.createElement('button');
    btn.className = 'btn btn-danger';
    btn.textContent = 'Remove';
    btn.addEventListener('click', async () => {
      await saveSettingsObject({
        ...currentState.settings,
        allowlistedDomains: currentState.settings.allowlistedDomains.filter((d) => d !== domain),
      }, 'Domain removed from allowlist');
    });

    li.append(span, btn);
    allowlistItems.appendChild(li);
  }
}

function renderCosmeticRules(customCosmeticRules) {
  const filter = cosmeticSearch.value.trim().toLowerCase();
  cosmeticList.textContent = '';
  const pairs = [];
  for (const [host, selectors] of Object.entries(customCosmeticRules || {})) {
    for (const selector of selectors) {
      const ruleText = `${host}##${selector}`;
      if (!filter || ruleText.toLowerCase().includes(filter)) {
        pairs.push({ host, selector, ruleText });
      }
    }
  }

  if (pairs.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = Object.keys(customCosmeticRules || {}).length === 0
      ? 'No custom cosmetic rules saved yet. Add one above or use "Pick Element" in the popup.'
      : 'No cosmetic rules match your search.';
    cosmeticList.appendChild(empty);
    return;
  }

  for (const { host, selector, ruleText } of pairs) {
    const row = document.createElement('div');
    row.className = 'item-row';

    const text = document.createElement('span');
    text.className = 'mono';
    text.textContent = ruleText;

    const btn = document.createElement('button');
    btn.className = 'btn btn-danger';
    btn.textContent = 'Delete';
    btn.addEventListener('click', async () => {
      try {
        await sendMessage({ type: 'REMOVE_CUSTOM_COSMETIC_RULE', hostname: host, selector });
        flashToast('Cosmetic rule deleted');
        await loadOptions();
      } catch (err) {
        flashToast(err.message, true);
      }
    });

    row.append(text, btn);
    cosmeticList.appendChild(row);
  }
}

function renderQuotas(meta, quotas) {
  quotasGrid.textContent = '';
  const staticUsed = meta?.totalRules ?? 0;
  const freeStatic = typeof quotas?.availableStaticRules === 'number' ? quotas.availableStaticRules : null;
  const staticTotalPool = staticUsed + (freeStatic ?? 0);
  const staticPct = staticTotalPool > 0 ? (staticUsed / staticTotalPool) * 100 : 0;

  const dynUsed = quotas?.dynamicRulesCount ?? 0;
  const dynMax = quotas?.maxDynamicRules ?? 30000;
  const dynPct = dynMax > 0 ? (dynUsed / dynMax) * 100 : 0;
  const freeText = freeStatic !== null ? `${freeStatic.toLocaleString()} free` : 'free count unavailable';
  const platformTag = quotas?.platformLabel ? `${quotas.platformLabel} · ` : '';
  const guaranteedText = typeof quotas?.guaranteedStaticRules === 'number'
    ? quotas.guaranteedStaticRules.toLocaleString()
    : '30,000';

  quotasGrid.append(
    makeBarRow(
      `Static Rules (${platformTag}${quotas?.enabledRulesets?.join(', ') || 'none'})`,
      `${staticUsed.toLocaleString()} used · ${freeText} (guaranteed min: ${guaranteedText})`,
      staticPct,
    ),
    makeBarRow(
      'Dynamic Rules (Allowlist + Custom + Subscriptions)',
      `${dynUsed.toLocaleString()} / ${dynMax.toLocaleString()}`,
      dynPct,
    ),
  );
}

const lastAutoUpdateEl = document.getElementById('last-auto-update');
const quickFixesStatusEl = document.getElementById('quick-fixes-status');
const syncQuickFixesBtn = document.getElementById('sync-quick-fixes-btn');
const sitePoliciesList = document.getElementById('site-policies-list');
const matrixSiteInput = document.getElementById('matrix-site-input');
const matrixTargetInput = document.getElementById('matrix-target-input');
const matrixModeSelect = document.getElementById('matrix-mode-select');
const matrixAddBtn = document.getElementById('matrix-add-btn');
const hostMatrixRulesList = document.getElementById('host-matrix-rules-list');
const syncStatusBadge = document.getElementById('sync-status-badge');
const syncPushBtn = document.getElementById('sync-push-btn');
const syncPullBtn = document.getElementById('sync-pull-btn');

const SITE_POLICY_LABELS = {
  noCosmetic: 'No Cosmetic',
  noPopups: 'Allow Popups',
  block3pScripts: 'Block 3p Scripts',
  block3pFrames: 'Block 3p Frames',
  blockRemoteFonts: 'Block Fonts',
  blockJavascript: 'No JS',
};

function renderHostMatrixRules(hostMatrix) {
  if (!hostMatrixRulesList) return;
  hostMatrixRulesList.textContent = '';

  const rows = [];
  for (const [siteHost, targets] of Object.entries(hostMatrix || {})) {
    for (const [tpHost, mode] of Object.entries(targets || {})) {
      rows.push({ siteHost, tpHost, mode });
    }
  }
  rows.sort((a, b) => `${a.siteHost}:${a.tpHost}`.localeCompare(`${b.siteHost}:${b.tpHost}`));

  if (rows.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No 3rd-party host matrix rules configured. Add one above or toggle inside the popup.';
    hostMatrixRulesList.appendChild(empty);
    return;
  }

  for (const { siteHost, tpHost, mode } of rows) {
    const row = document.createElement('div');
    row.className = 'item-row';

    const main = document.createElement('div');
    main.className = 'policy-row-main';

    const label = document.createElement('span');
    label.className = 'mono';
    label.textContent = `${siteHost} -> ${tpHost}`;

    const badge = document.createElement('span');
    badge.className = mode === 'block' ? 'policy-tag is-strict' : 'policy-tag';
    badge.textContent = mode.toUpperCase();
    main.append(label, badge);

    const actions = document.createElement('div');
    actions.className = 'matrix-row-actions';

    const flipBtn = document.createElement('button');
    flipBtn.className = 'btn btn-secondary';
    const nextMode = mode === 'block' ? 'allow' : 'block';
    flipBtn.textContent = `Switch to ${nextMode}`;
    flipBtn.addEventListener('click', async () => {
      try {
        await sendMessage({ type: 'SET_HOST_MATRIX_RULE', hostname: siteHost, targetHost: tpHost, mode: nextMode });
        flashToast(`${siteHost} -> ${tpHost}: ${nextMode}`);
        await loadOptions();
      } catch (err) {
        flashToast(err.message, true);
      }
    });

    const delBtn = document.createElement('button');
    delBtn.className = 'btn btn-danger';
    delBtn.textContent = 'Remove';
    delBtn.addEventListener('click', async () => {
      try {
        await sendMessage({ type: 'SET_HOST_MATRIX_RULE', hostname: siteHost, targetHost: tpHost, mode: 'neutral' });
        flashToast(`Removed matrix rule ${siteHost} -> ${tpHost}`);
        await loadOptions();
      } catch (err) {
        flashToast(err.message, true);
      }
    });

    actions.append(flipBtn, delBtn);
    row.append(main, actions);
    hostMatrixRulesList.appendChild(row);
  }
}

function renderSitePolicies(sitePolicies) {
  if (!sitePoliciesList) return;
  sitePoliciesList.textContent = '';

  const entries = Object.entries(sitePolicies || {})
    .map(([host, policy]) => ({
      host,
      activeKeys: Object.keys(SITE_POLICY_LABELS).filter((key) => Boolean(policy?.[key])),
    }))
    .filter((entry) => entry.activeKeys.length > 0)
    .sort((a, b) => a.host.localeCompare(b.host));

  if (entries.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No per-site overrides configured. Use Site Mode Switches in the popup on any site.';
    sitePoliciesList.appendChild(empty);
    return;
  }

  for (const { host, activeKeys } of entries) {
    const row = document.createElement('div');
    row.className = 'item-row';

    const main = document.createElement('div');
    main.className = 'policy-row-main';

    const hostEl = document.createElement('span');
    hostEl.className = 'mono';
    hostEl.textContent = host;

    const tags = document.createElement('div');
    tags.className = 'policy-tags';
    for (const key of activeKeys) {
      const tag = document.createElement('span');
      tag.className = key.startsWith('block') ? 'policy-tag is-strict' : 'policy-tag';
      tag.textContent = SITE_POLICY_LABELS[key];
      tags.appendChild(tag);
    }

    main.append(hostEl, tags);

    const clearBtn = document.createElement('button');
    clearBtn.className = 'btn btn-danger';
    clearBtn.textContent = 'Clear';
    clearBtn.addEventListener('click', async () => {
      try {
        await sendMessage({ type: 'CLEAR_SITE_POLICY', hostname: host });
        flashToast(`Cleared overrides for ${host}`);
        await loadOptions();
      } catch (err) {
        flashToast(err.message, true);
      }
    });

    row.append(main, clearBtn);
    sitePoliciesList.appendChild(row);
  }
}

function applyPayload(data) {
  currentState = data;
  renderOverview(data);
  renderListsTab(data);
  if (lastAutoUpdateEl) {
    if (data.lastAutoUpdateAt) {
      lastAutoUpdateEl.textContent = `Auto-updated: ${formatDateDDMMYY(data.lastAutoUpdateAt)} ${new Date(data.lastAutoUpdateAt).toLocaleTimeString()}`;
    } else if (data.settings?.features?.autoUpdateSubscriptions === false) {
      lastAutoUpdateEl.textContent = 'Auto-update: Off';
    } else {
      lastAutoUpdateEl.textContent = 'Auto-update: Scheduled (24h)';
    }
  }
  if (syncStatusBadge) {
    if (data.syncMeta?.updatedAt) {
      const kb = ((data.syncMeta.bytes ?? 0) / 1024).toFixed(1);
      syncStatusBadge.textContent = `Synced ${formatDateDDMMYY(data.syncMeta.updatedAt)} ${new Date(data.syncMeta.updatedAt).toLocaleTimeString()} · ${kb} KB`;
    } else {
      syncStatusBadge.textContent = 'Not synced yet';
    }
  }
  if (quickFixesStatusEl) {
    if (data.quickFixes?.error) {
      quickFixesStatusEl.textContent = `Error: ${data.quickFixes.error}`;
    } else if (data.quickFixes?.lastSyncedAt) {
      quickFixesStatusEl.textContent = `Synced ${formatDateDDMMYY(data.quickFixes.lastSyncedAt)} · ${data.quickFixes.networkCount} net · ${data.quickFixes.proceduralCount} proc`;
    } else {
      quickFixesStatusEl.textContent = 'Not synced yet';
    }
  }
  renderAllowlist(data.settings.allowlistedDomains);
  customNetworkText.value = data.settings.customNetworkRules.join('\n');
  updateNetworkValidationSummary();
  renderCosmeticRules(data.settings.customCosmeticRules);
  renderSitePolicies(data.settings.sitePolicies);
  renderHostMatrixRules(data.settings.hostMatrix);
  renderQuotas(data.meta, data.quotas);

  const caps = data.capabilities;
  if (caps) {
    if (caps.dnrMatchTester === false && testRunBtn && testOutput) {
      testRunBtn.disabled = true;
      testOutput.textContent = caps.dnrFeedbackNote || 'URL Match Tester requires Chrome Developer Mode.';
    } else if (testRunBtn) {
      testRunBtn.disabled = false;
    }
    if (syncPushBtn && syncPullBtn) {
      const syncSupported = caps.chromeSync !== false;
      syncPushBtn.disabled = !syncSupported;
      syncPullBtn.disabled = !syncSupported;
    }
  }
}

async function loadOptions() {
  try {
    const res = await sendMessage({ type: 'GET_OPTIONS_DATA' });
    applyPayload(res);
  } catch (err) {
    flashToast(err.message, true);
  }
}

async function saveSettingsObject(nextSettings, toastMsg = 'Saved & Synced') {
  try {
    await sendMessage({ type: 'SAVE_OPTIONS', settings: nextSettings });
    flashToast(toastMsg);
    await loadOptions();
  } catch (err) {
    flashToast(err.message, true);
  }
}

function focusCardById(cardId) {
  const el = document.getElementById(cardId);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  el.classList.add('is-highlighted');
  setTimeout(() => {
    el.classList.remove('is-highlighted');
  }, 1600);
}

function handleHashRoute(rawHash) {
  const hash = (rawHash || '').replace(/^#/, '');
  if (!hash) return;
  if (hash === 'dashboard-logger-card') {
    switchTab('logger');
    focusCardById('dashboard-logger-card');
    return;
  }
  if (hash === 'devtools-guide-card') {
    switchTab('logger');
    focusCardById('devtools-guide-card');
    return;
  }
  switchTab(hash);
}

// Navigation
for (const btn of navButtons) {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
}

if (loggerSearch) {
  loggerSearch.addEventListener('input', () => renderDashboardLogs(dashboardLogs));
}

if (loggerClearBtn) {
  loggerClearBtn.addEventListener('click', async () => {
    dashboardLogs = [];
    renderDashboardLogs(dashboardLogs);
    try {
      await sendMessage({ type: 'CLEAR_GLOBAL_LOGS' });
      flashToast('Live logger cleared');
    } catch (err) {
      flashToast(err.message, true);
    }
  });
}

if (showFullLoggerLink) {
  showFullLoggerLink.addEventListener('click', (e) => {
    e.preventDefault();
    focusCardById('devtools-guide-card');
    flashToast('Press F12 -> Shadow Blocker tab in Chrome DevTools for the full stream');
  });
}

// Global, Layer & Feature switches
globalToggle.addEventListener('change', async () => {
  await saveSettingsObject(
    { ...currentState.settings, enabledGlobal: globalToggle.checked },
    globalToggle.checked ? 'Protection enabled' : 'Protection paused',
  );
});

for (const toggle of rulesetToggles) {
  toggle.addEventListener('change', async () => {
    const key = toggle.dataset.ruleset;
    await saveSettingsObject({
      ...currentState.settings,
      enabledRulesets: {
        ...currentState.settings.enabledRulesets,
        [key]: toggle.checked,
      },
    });
  });
}

for (const toggle of featureToggles) {
  toggle.addEventListener('change', async () => {
    const key = toggle.dataset.feature;
    await saveSettingsObject({
      ...currentState.settings,
      features: {
        ...currentState.settings.features,
        [key]: toggle.checked,
      },
    });
  });
}

resetStatsBtn.addEventListener('click', async () => {
  try {
    await sendMessage({ type: 'RESET_STATS' });
    clearLocalLifetimeStats();
    flashToast('Stats cleared');
    await loadOptions();
  } catch (err) {
    flashToast(err.message, true);
  }
});

// Subscriptions
async function addSubscriptionFromInputs() {
  const name = subNameInput.value.trim();
  const url = subUrlInput.value.trim();
  if (!url) return;

  subAddBtn.disabled = true;
  subAddBtn.textContent = 'Compiling...';
  try {
    const res = await sendMessage({ type: 'ADD_SUBSCRIPTION', name, url });
    subNameInput.value = '';
    subUrlInput.value = '';
    applyPayload(res);
    flashToast('Filter list compiled & enabled');
  } catch (err) {
    flashToast(err.message, true);
  } finally {
    subAddBtn.disabled = false;
    subAddBtn.textContent = 'Add & Compile';
  }
}

subAddBtn.addEventListener('click', () => {
  void addSubscriptionFromInputs();
});

function subscribePreset(name, url) {
  subNameInput.value = name || '';
  subUrlInput.value = url || '';
  return addSubscriptionFromInputs();
}

for (const chip of presetButtons) {
  chip.addEventListener('click', () => {
    void subscribePreset(chip.dataset.presetName, chip.dataset.presetUrl);
  });
}

if (localeRecBtn) {
  localeRecBtn.addEventListener('click', () => {
    if (recommendedLocalePreset) {
      void subscribePreset(recommendedLocalePreset.name, recommendedLocalePreset.url);
    }
  });
}

refreshAllSubsBtn.addEventListener('click', async () => {
  refreshAllSubsBtn.disabled = true;
  refreshAllSubsBtn.textContent = 'Updating...';
  try {
    const res = await sendMessage({ type: 'REFRESH_SUBSCRIPTION' });
    applyPayload(res);
    flashToast('All subscriptions refreshed');
  } catch (err) {
    flashToast(err.message, true);
  } finally {
    refreshAllSubsBtn.disabled = false;
    refreshAllSubsBtn.textContent = 'Update All Lists';
  }
});

// Allowlist & Network Rules & Cosmetic Rules
async function addAllowlistDomain() {
  const raw = allowlistInput.value.trim();
  if (!raw || !currentState) return;
  const normalized = normalizeDomain(raw);
  if (!normalized) {
    flashToast('Enter a valid domain name', true);
    return;
  }
  allowlistInput.value = '';
  await saveSettingsObject({
    ...currentState.settings,
    allowlistedDomains: [...currentState.settings.allowlistedDomains, normalized],
  }, `Paused on ${normalized}`);
}

allowlistAddBtn.addEventListener('click', () => {
  void addAllowlistDomain();
});
allowlistInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void addAllowlistDomain();
});
allowlistSearch.addEventListener('input', () => {
  if (currentState) renderAllowlist(currentState.settings.allowlistedDomains);
});
allowlistClearBtn.addEventListener('click', async () => {
  if (!currentState) return;
  await saveSettingsObject({ ...currentState.settings, allowlistedDomains: [] }, 'Allowlist cleared');
});

customNetworkText.addEventListener('input', updateNetworkValidationSummary);
saveNetworkBtn.addEventListener('click', async () => {
  if (!currentState) return;
  const lines = customNetworkText.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  await saveSettingsObject({ ...currentState.settings, customNetworkRules: lines }, 'Network rules saved');
});

cosmeticSearch.addEventListener('input', () => {
  if (currentState) renderCosmeticRules(currentState.settings.customCosmeticRules);
});

async function addManualCosmeticRule() {
  const host = normalizeDomain(cosmeticDomainInput.value);
  const selector = cosmeticSelectorInput.value.trim();
  if (!host) {
    flashToast('Enter a valid domain (e.g. example.com)', true);
    return;
  }
  if (!selector) {
    flashToast('Enter a CSS selector', true);
    return;
  }
  let validCssOrProc = false;
  try {
    document.querySelectorAll(selector);
    validCssOrProc = true;
  } catch {
    validCssOrProc = Boolean(parseProceduralSelector(selector));
  }
  if (!validCssOrProc) {
    flashToast('Invalid CSS, :style(), :remove-attr(), or procedural selector syntax', true);
    return;
  }

  try {
    await sendMessage({ type: 'ADD_CUSTOM_COSMETIC_RULE', hostname: host, selector });
    cosmeticSelectorInput.value = '';
    flashToast(`Added cosmetic rule for ${host}`);
    await loadOptions();
  } catch (err) {
    flashToast(err.message, true);
  }
}

cosmeticAddBtn.addEventListener('click', () => {
  void addManualCosmeticRule();
});

if (syncQuickFixesBtn) {
  syncQuickFixesBtn.addEventListener('click', async () => {
    syncQuickFixesBtn.disabled = true;
    syncQuickFixesBtn.textContent = 'Syncing...';
    try {
      const res = await sendMessage({ type: 'SYNC_QUICK_FIXES' });
      applyPayload(res);
      flashToast('Live Quick Fixes synced');
    } catch (err) {
      flashToast(err.message, true);
    } finally {
      syncQuickFixesBtn.disabled = false;
      syncQuickFixesBtn.textContent = 'Sync Quick Fixes Now';
    }
  });
}

if (matrixAddBtn) {
  matrixAddBtn.addEventListener('click', async () => {
    const siteHost = normalizeDomain(matrixSiteInput.value);
    const targetHost = normalizeDomain(matrixTargetInput.value);
    const mode = matrixModeSelect.value;
    if (!siteHost || !targetHost) {
      flashToast('Enter both site host and 3p target host', true);
      return;
    }
    try {
      await sendMessage({ type: 'SET_HOST_MATRIX_RULE', hostname: siteHost, targetHost, mode });
      matrixTargetInput.value = '';
      flashToast(`Saved matrix rule: ${siteHost} -> ${targetHost} (${mode})`);
      await loadOptions();
    } catch (err) {
      flashToast(err.message, true);
    }
  });
}

// URL Match Tester
async function runUrlMatchTest() {
  const url = testUrlInput.value.trim();
  if (!url) return;
  testOutput.textContent = 'Testing...';
  try {
    const res = await sendMessage({
      type: 'TEST_URL_MATCH',
      url,
      resourceType: testTypeSelect.value,
      initiator: testInitiatorInput.value.trim() || undefined,
    });
    if (res.supported === false) {
      testOutput.textContent = res.reason || 'URL Match Tester is unavailable in this browser target.';
      return;
    }
    const matched = res.matchedRules ?? [];
    testOutput.textContent = matched.length === 0
      ? 'No DNR rules matched this request.'
      : JSON.stringify(matched, null, 2);
  } catch (err) {
    testOutput.textContent = `Error: ${err.message}`;
  }
}

testRunBtn.addEventListener('click', () => {
  void runUrlMatchTest();
});
testUrlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void runUrlMatchTest();
});

// Chrome Account Sync
if (syncPushBtn) {
  syncPushBtn.addEventListener('click', async () => {
    syncPushBtn.disabled = true;
    syncPushBtn.textContent = 'Syncing...';
    try {
      const res = await sendMessage({ type: 'SYNC_PUSH_CHROME' });
      applyPayload(res);
      flashToast('Settings pushed to Chrome Sync');
    } catch (err) {
      flashToast(err.message, true);
    } finally {
      syncPushBtn.disabled = false;
      syncPushBtn.textContent = 'Push to Chrome Sync';
    }
  });
}

if (syncPullBtn) {
  syncPullBtn.addEventListener('click', async () => {
    syncPullBtn.disabled = true;
    syncPullBtn.textContent = 'Pulling...';
    try {
      const res = await sendMessage({ type: 'SYNC_PULL_CHROME' });
      applyPayload(res);
      flashToast('Settings pulled from Chrome Sync');
    } catch (err) {
      flashToast(err.message, true);
    } finally {
      syncPullBtn.disabled = false;
      syncPullBtn.textContent = 'Pull from Chrome Sync';
    }
  });
}

// Backup, Import & Reset
exportBackupBtn.addEventListener('click', async () => {
  try {
    const { backup } = await sendMessage({ type: 'EXPORT_BACKUP' });
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shadow-blocker-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    flashToast('Backup exported');
  } catch (err) {
    flashToast(err.message, true);
  }
});

importBackupInput.addEventListener('change', async () => {
  const file = importBackupInput.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const backup = JSON.parse(text);
    const res = await sendMessage({ type: 'IMPORT_BACKUP', backup });
    applyPayload(res);
    flashToast('Backup imported & synced');
  } catch (err) {
    flashToast(`Import failed: ${err.message}`, true);
  } finally {
    importBackupInput.value = '';
  }
});

resetAllBtn.addEventListener('click', async () => {
  if (!resetArmed) {
    resetArmed = true;
    resetAllBtn.textContent = 'Click again to confirm reset';
    clearTimeout(resetArmTimer);
    resetArmTimer = setTimeout(() => {
      resetArmed = false;
      resetAllBtn.textContent = 'Reset All Settings';
    }, 3500);
    return;
  }
  resetArmed = false;
  clearTimeout(resetArmTimer);
  resetAllBtn.textContent = 'Reset All Settings';
  try {
    const res = await sendMessage({ type: 'RESET_ALL_SETTINGS' });
    clearLocalLifetimeStats();
    applyPayload(res);
    flashToast('All settings reset to defaults');
  } catch (err) {
    flashToast(err.message, true);
  }
});

// Hydrate dashboard immediately from localStorage, honor hash tab, and auto-refresh stats
renderStatsSection(readLocalLifetimeStats());
if (location.hash) {
  handleHashRoute(location.hash);
}
window.addEventListener('hashchange', () => {
  if (location.hash) handleHashRoute(location.hash);
});

setInterval(async () => {
  if (!document.hidden && activeTab === 'overview') {
    try {
      const res = await sendMessage({ type: 'GET_OPTIONS_DATA' });
      if (currentState) {
        currentState.stats = res.stats;
        currentState.quotas = res.quotas;
      } else {
        currentState = res;
      }
      renderOverview(res);
      renderQuotas(res.meta, res.quotas);
    } catch {
      // Ignore transient poll errors
    }
  }
}, 3000);

connectDashboardLogger();
void loadOptions();
