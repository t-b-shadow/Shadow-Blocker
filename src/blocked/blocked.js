const hostEl = document.getElementById('blocked-host');
const urlEl = document.getElementById('blocked-url');
const ruleEl = document.getElementById('blocked-rule');
const goBackBtn = document.getElementById('go-back-btn');
const bypassSessionBtn = document.getElementById('bypass-session-btn');
const allowlistPermBtn = document.getElementById('allowlist-perm-btn');

let blockedInfo = {
  url: '',
  hostname: '',
  ruleId: null,
};

async function init() {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'GET_LAST_SECURITY_BLOCK' });
    if (res?.ok && res.block?.url) {
      blockedInfo = res.block;
    }
  } catch {
    // Fallback below
  }

  if (!blockedInfo.url && document.referrer) {
    try {
      const parsed = new URL(document.referrer);
      blockedInfo.url = parsed.toString();
      blockedInfo.hostname = parsed.hostname;
    } catch {
      // Ignore
    }
  }

  hostEl.textContent = blockedInfo.hostname || 'Blocked domain';
  urlEl.textContent = blockedInfo.url || 'Target URL unavailable';
  ruleEl.textContent = blockedInfo.ruleId ? `security #${blockedInfo.ruleId}` : 'security';

  if (!blockedInfo.hostname || !blockedInfo.url) {
    bypassSessionBtn.disabled = true;
    allowlistPermBtn.disabled = true;
  }
}

goBackBtn.addEventListener('click', () => {
  if (history.length > 1) {
    history.back();
  } else {
    window.close();
  }
});

bypassSessionBtn.addEventListener('click', async () => {
  if (!blockedInfo.hostname || !blockedInfo.url) return;
  bypassSessionBtn.disabled = true;
  try {
    await chrome.runtime.sendMessage({
      type: 'ALLOW_SECURITY_SESSION_BYPASS',
      hostname: blockedInfo.hostname,
    });
    location.replace(blockedInfo.url);
  } catch {
    bypassSessionBtn.disabled = false;
  }
});

allowlistPermBtn.addEventListener('click', async () => {
  if (!blockedInfo.hostname || !blockedInfo.url) return;
  allowlistPermBtn.disabled = true;
  try {
    await chrome.runtime.sendMessage({
      type: 'TOGGLE_SITE_ALLOWLIST',
      hostname: blockedInfo.hostname,
    });
    location.replace(blockedInfo.url);
  } catch {
    allowlistPermBtn.disabled = false;
  }
});

void init();
