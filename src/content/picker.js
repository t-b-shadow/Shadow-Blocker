(() => {
  if (window.__shadowBlockerPickerActive) {
    return;
  }
  window.__shadowBlockerPickerActive = true;

  const host = document.createElement('div');
  host.id = 'shadow-blocker-picker-host';
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const shadow = host.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = `
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    [hidden] { display: none !important; }
    .highlight {
      position: fixed;
      border: 2px solid #6366f1;
      background: rgba(99, 102, 241, 0.22);
      border-radius: 3px;
      pointer-events: none;
      transition: all 60ms ease-out;
      box-shadow: 0 0 0 1px rgba(255,255,255,0.4) inset;
    }
    .tag {
      position: fixed;
      background: #1e1b4b;
      color: #e0e7ff;
      font-size: 11px;
      font-weight: 600;
      padding: 3px 7px;
      border-radius: 4px;
      pointer-events: none;
      white-space: nowrap;
      box-shadow: 0 2px 8px rgba(0,0,0,0.35);
    }
    .panel {
      position: fixed;
      bottom: 18px;
      right: 18px;
      width: 340px;
      background: #0f172a;
      color: #f8fafc;
      border: 1px solid #334155;
      border-radius: 10px;
      padding: 12px;
      pointer-events: auto;
      box-shadow: 0 14px 36px rgba(0,0,0,0.45);
      display: flex;
      flex-direction: column;
      gap: 9px;
      font-size: 12px;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-weight: 700;
      font-size: 13px;
      color: #c7d2fe;
    }
    .hint { color: #94a3b8; font-size: 11px; line-height: 1.4; }
    .selector-input {
      width: 100%;
      background: #1e293b;
      color: #f8fafc;
      border: 1px solid #475569;
      border-radius: 6px;
      padding: 7px 8px;
      font-family: ui-monospace, monospace;
      font-size: 11px;
      outline: none;
    }
    .selector-input:focus { border-color: #6366f1; }
    .row { display: flex; gap: 6px; align-items: center; }
    button {
      border: none;
      border-radius: 6px;
      padding: 6px 10px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-secondary { background: #1e293b; color: #e2e8f0; border: 1px solid #334155; }
    .btn-secondary:hover { background: #334155; }
    .btn-primary { background: #4f46e5; color: #ffffff; flex: 1; }
    .btn-primary:hover { background: #4338ca; }
    .btn-danger { background: #334155; color: #fda4af; }
    .meta { color: #a5b4fc; font-size: 11px; }
  `;

  const highlight = document.createElement('div');
  highlight.className = 'highlight';
  highlight.style.display = 'none';

  const tag = document.createElement('div');
  tag.className = 'tag';
  tag.style.display = 'none';

  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.innerHTML = `
    <div class="header">
      <span>Shadow Blocker — Element Picker</span>
      <button class="btn-danger" data-action="cancel">Esc</button>
    </div>
    <div class="hint" data-role="hint">Hover any ad or overlay and click to select. Scroll wheel adjusts container depth.</div>
    <input class="selector-input" data-role="selector" placeholder="CSS selector..." hidden />
    <div class="meta" data-role="matches" hidden></div>
    <div class="row" data-role="depth-controls" hidden>
      <button class="btn-secondary" data-action="parent">Wider (Parent)</button>
      <button class="btn-secondary" data-action="child">Narrower (Child)</button>
      <button class="btn-secondary" data-action="preview">Preview</button>
    </div>
    <div class="row" data-role="save-controls" hidden>
      <button class="btn-primary" data-action="save">Hide Element</button>
      <button class="btn-secondary" data-action="reselect">Re-pick</button>
    </div>
  `;

  shadow.append(style, highlight, tag, panel);
  (document.documentElement || document.body).appendChild(host);

  const hintEl = panel.querySelector('[data-role="hint"]');
  const selectorInput = panel.querySelector('[data-role="selector"]');
  const matchesEl = panel.querySelector('[data-role="matches"]');
  const depthControls = panel.querySelector('[data-role="depth-controls"]');
  const saveControls = panel.querySelector('[data-role="save-controls"]');

  let locked = false;
  let previewing = false;
  let currentEl = null;
  let lockedChildStack = [];
  let previewStyleEl = null;

  function cssEscape(str) {
    return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(str) : str.replace(/([^\w-])/g, '\\$1');
  }

  function isStableToken(token) {
    if (!token || token.length > 48) return false;
    // Skip obvious randomized CSS-in-JS hashes while preserving readable names
    return !/^[a-z]{1,3}-[a-f0-9]{6,}$/i.test(token) && !/\d{6,}/.test(token);
  }

  function generateSelector(el) {
    if (!el || el === document.documentElement || el === document.body) {
      return el?.tagName?.toLowerCase() ?? '';
    }
    if (el.id && isStableToken(el.id)) {
      const idSel = `#${cssEscape(el.id)}`;
      if (document.querySelectorAll(idSel).length === 1) return idSel;
    }

    const parts = [];
    let node = el;
    let depth = 0;
    while (node && node.nodeType === 1 && node !== document.body && depth < 4) {
      let part = node.tagName.toLowerCase();
      if (node.id && isStableToken(node.id)) {
        part = `#${cssEscape(node.id)}`;
        parts.unshift(part);
        break;
      }

      const stableClasses = [...node.classList].filter(isStableToken).slice(0, 2);
      if (stableClasses.length > 0) {
        part += stableClasses.map((c) => `.${cssEscape(c)}`).join('');
      } else if (node.parentElement) {
        const siblings = [...node.parentElement.children].filter((s) => s.tagName === node.tagName);
        if (siblings.length > 1) {
          part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
        }
      }

      parts.unshift(part);
      const candidate = parts.join(' > ');
      try {
        if (document.querySelectorAll(candidate).length <= 3 && stableClasses.length > 0) {
          return candidate;
        }
      } catch {
        // Continue climbing
      }
      node = node.parentElement;
      depth += 1;
    }
    return parts.join(' > ');
  }

  function drawHighlight(el) {
    if (!el || el === host || el === document.documentElement) {
      highlight.style.display = 'none';
      tag.style.display = 'none';
      return;
    }
    const rect = el.getBoundingClientRect();
    highlight.style.display = 'block';
    highlight.style.left = `${rect.left}px`;
    highlight.style.top = `${rect.top}px`;
    highlight.style.width = `${Math.max(0, rect.width)}px`;
    highlight.style.height = `${Math.max(0, rect.height)}px`;

    const idPart = el.id ? `#${el.id}` : '';
    const classPart = el.classList.length ? `.${[...el.classList].slice(0, 2).join('.')}` : '';
    tag.textContent = `${el.tagName.toLowerCase()}${idPart}${classPart} (${Math.round(rect.width)}x${Math.round(rect.height)})`;
    tag.style.display = 'block';
    tag.style.left = `${Math.max(6, Math.min(window.innerWidth - 220, rect.left))}px`;
    tag.style.top = `${rect.top > 28 ? rect.top - 24 : rect.bottom + 6}px`;
  }

  function updateSelectorUI(selectorText) {
    selectorInput.value = selectorText;
    try {
      const count = selectorText ? document.querySelectorAll(selectorText).length : 0;
      matchesEl.textContent = `Matches ${count} element${count === 1 ? '' : 's'} on this page`;
    } catch {
      matchesEl.textContent = 'Invalid CSS selector syntax';
    }
    if (previewing) applyPreview(selectorText);
  }

  function applyPreview(selectorText) {
    if (!previewStyleEl) {
      previewStyleEl = document.createElement('style');
      (document.head || document.documentElement).appendChild(previewStyleEl);
    }
    try {
      document.querySelectorAll(selectorText);
      previewStyleEl.textContent = `${selectorText}{display:none!important;visibility:hidden!important}`;
    } catch {
      previewStyleEl.textContent = '';
    }
  }

  function clearPreview() {
    previewing = false;
    if (previewStyleEl) {
      previewStyleEl.remove();
      previewStyleEl = null;
    }
  }

  function setLockedState(isLocked, el = null) {
    locked = isLocked;
    selectorInput.hidden = !isLocked;
    matchesEl.hidden = !isLocked;
    depthControls.hidden = !isLocked;
    saveControls.hidden = !isLocked;

    if (isLocked && el) {
      currentEl = el;
      hintEl.textContent = 'Adjust container depth or edit selector, then click Hide Element.';
      drawHighlight(el);
      updateSelectorUI(generateSelector(el));
    } else {
      clearPreview();
      lockedChildStack = [];
      hintEl.textContent = 'Hover any ad or overlay and click to select. Scroll wheel adjusts container depth.';
    }
  }

  function cleanup() {
    clearPreview();
    document.removeEventListener('mousemove', onMouseMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('wheel', onWheel, true);
    document.removeEventListener('keydown', onKeyDown, true);
    host.remove();
    delete window.__shadowBlockerPickerActive;
  }

  function onMouseMove(event) {
    if (locked) return;
    const target = document.elementFromPoint(event.clientX, event.clientY);
    if (!target || target === host || host.contains(target)) return;
    currentEl = target;
    drawHighlight(target);
  }

  function onClick(event) {
    if (event.composedPath().includes(host)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!locked && currentEl) {
      lockedChildStack = [];
      setLockedState(true, currentEl);
    }
  }

  function stepParent() {
    if (!currentEl || !currentEl.parentElement || currentEl.parentElement === document.body) return;
    lockedChildStack.push(currentEl);
    currentEl = currentEl.parentElement;
    drawHighlight(currentEl);
    if (locked) updateSelectorUI(generateSelector(currentEl));
  }

  function stepChild() {
    if (lockedChildStack.length > 0) {
      currentEl = lockedChildStack.pop();
    } else if (currentEl?.firstElementChild) {
      currentEl = currentEl.firstElementChild;
    } else {
      return;
    }
    drawHighlight(currentEl);
    if (locked) updateSelectorUI(generateSelector(currentEl));
  }

  function onWheel(event) {
    if (!currentEl || event.composedPath().includes(host)) return;
    event.preventDefault();
    if (event.deltaY < 0) stepParent();
    else stepChild();
  }

  function onKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      cleanup();
    }
  }

  selectorInput.addEventListener('input', () => {
    updateSelectorUI(selectorInput.value.trim());
  });

  panel.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;

    if (action === 'cancel') {
      cleanup();
    } else if (action === 'parent') {
      stepParent();
    } else if (action === 'child') {
      stepChild();
    } else if (action === 'reselect') {
      setLockedState(false);
    } else if (action === 'preview') {
      previewing = !previewing;
      btn.textContent = previewing ? 'Stop Preview' : 'Preview';
      if (previewing) applyPreview(selectorInput.value.trim());
      else clearPreview();
    } else if (action === 'save') {
      const selector = selectorInput.value.trim();
      if (!selector) return;
      try {
        document.querySelectorAll(selector);
      } catch {
        matchesEl.textContent = 'Fix invalid CSS selector before saving.';
        return;
      }

      chrome.runtime.sendMessage(
        {
          type: 'ADD_CUSTOM_COSMETIC_RULE',
          hostname: location.hostname,
          selector,
        },
        () => {
          const styleEl = document.getElementById('shadow-blocker-cosmetic-custom') || document.createElement('style');
          styleEl.id = 'shadow-blocker-cosmetic-custom';
          styleEl.textContent = `${styleEl.textContent ? `${styleEl.textContent}\n` : ''}${selector}{display:none!important;visibility:hidden!important}`;
          if (!styleEl.isConnected) {
            (document.head || document.documentElement).appendChild(styleEl);
          }
          cleanup();
        },
      );
    }
  });

  document.addEventListener('mousemove', onMouseMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('wheel', onWheel, { capture: true, passive: false });
  document.addEventListener('keydown', onKeyDown, true);
})();
