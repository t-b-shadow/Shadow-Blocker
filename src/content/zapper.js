(() => {
  if (window.__shadowBlockerZapperActive) {
    return;
  }
  window.__shadowBlockerZapperActive = true;

  const host = document.createElement('div');
  host.id = 'shadow-blocker-zapper-host';
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const shadow = host.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = `
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    .highlight {
      position: fixed;
      border: 2px solid #f59e0b;
      background: rgba(245, 158, 11, 0.22);
      border-radius: 3px;
      pointer-events: none;
      transition: all 50ms ease-out;
      box-shadow: 0 0 0 1px rgba(255,255,255,0.35) inset;
    }
    .tag {
      position: fixed;
      background: #451a03;
      color: #fef3c7;
      font-size: 11px;
      font-weight: 600;
      padding: 3px 7px;
      border-radius: 4px;
      pointer-events: none;
      white-space: nowrap;
      box-shadow: 0 2px 8px rgba(0,0,0,0.4);
    }
    .hud {
      position: fixed;
      bottom: 18px;
      right: 18px;
      background: #0f172a;
      color: #f8fafc;
      border: 1px solid #f59e0b;
      border-radius: 10px;
      padding: 10px 12px;
      pointer-events: auto;
      box-shadow: 0 14px 36px rgba(0,0,0,0.45);
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 12px;
    }
    .title {
      font-weight: 700;
      color: #fcd34d;
    }
    .sub {
      color: #94a3b8;
      font-size: 11px;
    }
    .count {
      background: rgba(245, 158, 11, 0.18);
      color: #fcd34d;
      padding: 2px 7px;
      border-radius: 999px;
      font-weight: 700;
      font-size: 11px;
    }
    button {
      border: none;
      border-radius: 6px;
      padding: 5px 9px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-undo {
      background: #1e293b;
      color: #e2e8f0;
      border: 1px solid #334155;
    }
    .btn-undo:disabled { opacity: 0.4; cursor: not-allowed; }
    .btn-done { background: #f59e0b; color: #0f172a; }
  `;

  const highlight = document.createElement('div');
  highlight.className = 'highlight';
  highlight.style.display = 'none';

  const tag = document.createElement('div');
  tag.className = 'tag';
  tag.style.display = 'none';

  const hud = document.createElement('div');
  hud.className = 'hud';
  hud.innerHTML = `
    <div>
      <div class="title">Element Zapper</div>
      <div class="sub">Click to delete · Wheel adjusts container</div>
    </div>
    <span class="count" data-role="count">0</span>
    <button class="btn-undo" data-action="undo" disabled>Undo</button>
    <button class="btn-done" data-action="done">Done (Esc)</button>
  `;

  shadow.append(style, highlight, tag, hud);
  (document.documentElement || document.body).appendChild(host);

  const countEl = hud.querySelector('[data-role="count"]');
  const undoBtn = hud.querySelector('[data-action="undo"]');

  let currentEl = null;
  let childStack = [];
  const undoStack = [];

  function updateHud() {
    countEl.textContent = String(undoStack.length);
    undoBtn.disabled = undoStack.length === 0;
  }

  function drawHighlight(el) {
    if (!el || el === host || el === document.documentElement || el === document.body) {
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
    tag.textContent = `Zap ${el.tagName.toLowerCase()}${idPart}${classPart} (${Math.round(rect.width)}x${Math.round(rect.height)})`;
    tag.style.display = 'block';
    tag.style.left = `${Math.max(6, Math.min(window.innerWidth - 240, rect.left))}px`;
    tag.style.top = `${rect.top > 28 ? rect.top - 24 : rect.bottom + 6}px`;
  }

  function unlockScrollIfStuck() {
    for (const el of [document.documentElement, document.body]) {
      if (!el) continue;
      const st = getComputedStyle(el);
      if (st.overflow === 'hidden' || st.overflowY === 'hidden') {
        el.style.setProperty('overflow', 'auto', 'important');
        el.style.setProperty('overflow-y', 'auto', 'important');
      }
    }
  }

  function cleanup() {
    document.removeEventListener('mousemove', onMouseMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('wheel', onWheel, true);
    document.removeEventListener('keydown', onKeyDown, true);
    host.remove();
    delete window.__shadowBlockerZapperActive;
  }

  function onMouseMove(event) {
    const target = document.elementFromPoint(event.clientX, event.clientY);
    if (!target || target === host || host.contains(target)) return;
    currentEl = target;
    childStack = [];
    drawHighlight(target);
  }

  function onClick(event) {
    if (event.composedPath().includes(host)) return;
    event.preventDefault();
    event.stopPropagation();

    if (!currentEl || currentEl === document.body || currentEl === document.documentElement) {
      return;
    }

    const parent = currentEl.parentNode;
    const nextSibling = currentEl.nextSibling;
    if (parent) {
      undoStack.push({ element: currentEl, parent, nextSibling });
      currentEl.remove();
      unlockScrollIfStuck();
      updateHud();
    }
    currentEl = null;
    childStack = [];
    highlight.style.display = 'none';
    tag.style.display = 'none';
  }

  function onWheel(event) {
    if (!currentEl || event.composedPath().includes(host)) return;
    event.preventDefault();
    if (event.deltaY < 0) {
      if (currentEl.parentElement && currentEl.parentElement !== document.body) {
        childStack.push(currentEl);
        currentEl = currentEl.parentElement;
        drawHighlight(currentEl);
      }
    } else if (childStack.length > 0) {
      currentEl = childStack.pop();
      drawHighlight(currentEl);
    } else if (currentEl.firstElementChild) {
      currentEl = currentEl.firstElementChild;
      drawHighlight(currentEl);
    }
  }

  function onKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      cleanup();
    }
  }

  hud.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'done') {
      cleanup();
    } else if (action === 'undo') {
      const last = undoStack.pop();
      if (last && last.parent.isConnected) {
        last.parent.insertBefore(last.element, last.nextSibling);
      }
      updateHud();
    }
  });

  document.addEventListener('mousemove', onMouseMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('wheel', onWheel, { capture: true, passive: false });
  document.addEventListener('keydown', onKeyDown, true);
})();
