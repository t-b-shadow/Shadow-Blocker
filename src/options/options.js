const quotasGrid = document.getElementById('quotas-grid');
const saveStatus = document.getElementById('save-status');
const allowlistInput = document.getElementById('allowlist-input');
const allowlistAddBtn = document.getElementById('allowlist-add-btn');
const allowlistItems = document.getElementById('allowlist-items');
const customNetworkText = document.getElementById('custom-network-text');
const saveNetworkBtn = document.getElementById('save-network-btn');
const cosmeticList = document.getElementById('cosmetic-list');
const testUrlInput = document.getElementById('test-url');
const testTypeSelect = document.getElementById('test-type');
const testInitiatorInput = document.getElementById('test-initiator');
const testRunBtn = document.getElementById('test-run-btn');
const testOutput = document.getElementById('test-output');

let currentSettings = null;
let statusTimer = null;

function flashStatus(text = 'Saved') {
  saveStatus.textContent = text;
  saveStatus.hidden = false;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    saveStatus.hidden = true;
  }, 1800);
}

function sendMessage(payload) {
  return chrome.runtime.sendMessage(payload);
}

function renderQuotas(meta, quotas) {
  quotasGrid.textContent = '';
  const items = [
    { val: meta?.totalRules?.toLocaleString() ?? '0', lbl: 'Compiled Static Rules' },
    { val: quotas.availableStaticRules.toLocaleString(), lbl: 'Remaining Static Pool' },
    { val: `${quotas.dynamicRulesCount} / ${quotas.maxDynamicRules.toLocaleString()}`, lbl: 'Dynamic Rules Used' },
    { val: quotas.enabledRulesets.join(', ') || 'none', lbl: 'Enabled Static Rulesets' },
  ];

  for (const item of items) {
    const box = document.createElement('div');
    box.className = 'quota-box';
    const val = document.createElement('div');
    val.className = 'quota-val';
    val.textContent = item.val;
    const lbl = document.createElement('div');
    lbl.className = 'quota-lbl';
    lbl.textContent = item.lbl;
    box.append(val, lbl);
    quotasGrid.appendChild(box);
  }
}

function renderAllowlist(domains) {
  allowlistItems.textContent = '';
  if (domains.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'muted';
    empty.textContent = 'No domains allowlisted.';
    allowlistItems.appendChild(empty);
    return;
  }

  for (const domain of domains) {
    const li = document.createElement('li');
    li.className = 'item-row';

    const span = document.createElement('span');
    span.className = 'mono';
    span.textContent = domain;

    const btn = document.createElement('button');
    btn.className = 'btn btn-danger';
    btn.textContent = 'Remove';
    btn.addEventListener('click', async () => {
      const next = {
        ...currentSettings,
        allowlistedDomains: currentSettings.allowlistedDomains.filter((d) => d !== domain),
      };
      await saveAllSettings(next);
    });

    li.append(span, btn);
    allowlistItems.appendChild(li);
  }
}

function renderCosmeticRules(customCosmeticRules) {
  cosmeticList.textContent = '';
  const entries = Object.entries(customCosmeticRules || {});
  if (entries.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No custom cosmetic rules saved yet. Use "Pick Element" in the popup to create one.';
    cosmeticList.appendChild(empty);
    return;
  }

  for (const [host, selectors] of entries) {
    for (const selector of selectors) {
      const row = document.createElement('div');
      row.className = 'item-row';

      const text = document.createElement('span');
      text.className = 'mono';
      text.textContent = `${host}##${selector}`;

      const btn = document.createElement('button');
      btn.className = 'btn btn-danger';
      btn.textContent = 'Delete';
      btn.addEventListener('click', async () => {
        await sendMessage({ type: 'REMOVE_CUSTOM_COSMETIC_RULE', hostname: host, selector });
        flashStatus('Rule removed');
        await loadOptions();
      });

      row.append(text, btn);
      cosmeticList.appendChild(row);
    }
  }
}

async function saveAllSettings(nextSettings) {
  const res = await sendMessage({ type: 'SAVE_OPTIONS', settings: nextSettings });
  if (res?.ok) {
    flashStatus('Saved & Synced');
    await loadOptions();
  } else {
    flashStatus(res?.error || 'Save failed');
  }
}

async function loadOptions() {
  const res = await sendMessage({ type: 'GET_OPTIONS_DATA' });
  if (!res?.ok) return;

  currentSettings = res.settings;
  renderQuotas(res.meta, res.quotas);
  renderAllowlist(currentSettings.allowlistedDomains);
  customNetworkText.value = currentSettings.customNetworkRules.join('\n');
  renderCosmeticRules(currentSettings.customCosmeticRules);
}

allowlistAddBtn.addEventListener('click', async () => {
  const raw = allowlistInput.value.trim();
  if (!raw || !currentSettings) return;
  allowlistInput.value = '';
  await saveAllSettings({
    ...currentSettings,
    allowlistedDomains: [...currentSettings.allowlistedDomains, raw],
  });
});

saveNetworkBtn.addEventListener('click', async () => {
  if (!currentSettings) return;
  const lines = customNetworkText.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  await saveAllSettings({
    ...currentSettings,
    customNetworkRules: lines,
  });
});

testRunBtn.addEventListener('click', async () => {
  const url = testUrlInput.value.trim();
  if (!url) return;
  testOutput.textContent = 'Testing...';
  const res = await sendMessage({
    type: 'TEST_URL_MATCH',
    url,
    resourceType: testTypeSelect.value,
    initiator: testInitiatorInput.value.trim() || undefined,
  });

  if (!res?.ok) {
    testOutput.textContent = `Error: ${res?.error || 'Failed to test URL'}`;
    return;
  }

  if (res.matchedRules.length === 0) {
    testOutput.textContent = 'No DNR rules matched this request.';
  } else {
    testOutput.textContent = JSON.stringify(res.matchedRules, null, 2);
  }
});

void loadOptions();
