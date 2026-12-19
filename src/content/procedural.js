(() => {
  if (!/^https?:$/i.test(location.protocol) || !location.hostname) {
    return;
  }

  let activeRules = [];
  let sweepTimer = null;
  let observer = null;

  function compileMatcher(matcher) {
    if (!matcher) return null;
    if (matcher.isRegex) {
      try {
        const re = new RegExp(matcher.pattern, matcher.flags || '');
        return (text) => re.test(text);
      } catch {
        return null;
      }
    }
    const needle = matcher.text ?? '';
    return needle ? (text) => text.includes(needle) : null;
  }

  function prepareRules(rawRules) {
    return rawRules
      .map((rule) => {
        const compiledOps = (rule.ops || []).map((op) => ({
          ...op,
          matchFn: compileMatcher(op.matcher),
        }));
        return { baseSelector: rule.baseSelector, ops: compiledOps };
      })
      .filter((r) => r.baseSelector && r.ops.length > 0);
  }

  function matchesElement(el, ops) {
    for (const op of ops) {
      if (op.type === 'has-text') {
        if (!op.matchFn || !op.matchFn(el.textContent || '')) return false;
      } else if (op.type === 'has') {
        let children;
        try {
          children = el.querySelectorAll(op.selector);
        } catch {
          return false;
        }
        if (!children || children.length === 0) return false;
        if (op.matchFn) {
          let found = false;
          for (const child of children) {
            if (op.matchFn(child.textContent || '')) {
              found = true;
              break;
            }
          }
          if (!found) return false;
        }
      } else if (op.type === 'matches-css') {
        const actual = getComputedStyle(el).getPropertyValue(op.prop).trim();
        if (actual !== op.value) return false;
      }
    }
    return true;
  }

  function resolveTarget(el, ops) {
    let target = el;
    let shouldRemove = false;
    let styleCss = null;
    const removeAttrMatchers = [];

    for (const op of ops) {
      if (op.type === 'upward') {
        if (typeof op.steps === 'number') {
          for (let i = 0; i < op.steps && target; i += 1) {
            target = target.parentElement;
          }
        } else if (op.selector && target) {
          target = target.closest(op.selector);
        }
      } else if (op.type === 'remove') {
        shouldRemove = true;
      } else if (op.type === 'style' && op.cssText) {
        styleCss = styleCss ? `${styleCss};${op.cssText}` : op.cssText;
      } else if (op.type === 'remove-attr' && op.matcher) {
        const attrFn = compileMatcher(op.matcher);
        if (attrFn) removeAttrMatchers.push(op.matcher.isRegex ? attrFn : (name) => name === op.matcher.text);
      }
    }

    return { target, shouldRemove, styleCss, removeAttrMatchers };
  }

  function runProceduralSweep() {
    sweepTimer = null;
    if (!activeRules.length) return;

    for (const rule of activeRules) {
      let candidates;
      try {
        candidates = document.querySelectorAll(rule.baseSelector);
      } catch {
        continue;
      }

      for (const el of candidates) {
        if (!(el instanceof HTMLElement)) continue;
        if (el.dataset.shadowProcDone === '1') continue;
        if (!matchesElement(el, rule.ops)) continue;

        const { target, shouldRemove, styleCss, removeAttrMatchers } = resolveTarget(el, rule.ops);
        if (!target || target === document.body || target === document.documentElement) continue;

        el.dataset.shadowProcDone = '1';
        if (shouldRemove) {
          target.remove();
        } else if (removeAttrMatchers.length > 0 || styleCss) {
          if (removeAttrMatchers.length > 0 && target.getAttributeNames) {
            for (const attr of target.getAttributeNames()) {
              if (removeAttrMatchers.some((fn) => fn(attr))) {
                target.removeAttribute(attr);
              }
            }
          }
          if (styleCss) {
            const parts = styleCss.split(';').map((s) => s.trim()).filter(Boolean);
            for (const decl of parts) {
              const colonIdx = decl.indexOf(':');
              if (colonIdx <= 0) continue;
              const prop = decl.slice(0, colonIdx).trim();
              let val = decl.slice(colonIdx + 1).trim();
              const isImp = /\s*!important$/i.test(val);
              if (isImp) val = val.replace(/\s*!important$/i, '').trim();
              target.style.setProperty(prop, val, isImp ? 'important' : '');
            }
          }
        } else {
          target.style.setProperty('display', 'none', 'important');
          target.style.setProperty('visibility', 'hidden', 'important');
        }
      }
    }
  }

  function scheduleSweep() {
    if (sweepTimer !== null) return;
    sweepTimer = setTimeout(runProceduralSweep, 180);
  }

  chrome.runtime.sendMessage(
    { type: 'GET_PROCEDURAL_RULES', hostname: location.hostname },
    (response) => {
      if (chrome.runtime.lastError || !response?.ok || !response.active) {
        return;
      }
      if (!Array.isArray(response.rules) || response.rules.length === 0) {
        return;
      }

      activeRules = prepareRules(response.rules);
      if (activeRules.length === 0) return;

      runProceduralSweep();
      const target = document.body || document.documentElement;
      if (target) {
        observer = new MutationObserver(scheduleSweep);
        observer.observe(target, { childList: true, subtree: true });
      }
    },
  );
})();
