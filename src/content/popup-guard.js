(() => {
  if (window.__shadowBlockerPopupGuardActive) return;
  window.__shadowBlockerPopupGuardActive = true;

  let guardActive = true;
  let popupBlockerEnabled = true;

  const TRUSTED_AUTH_HOST_RE = /(?:^|\.)(?:accounts\.google\.com|github\.com|login\.microsoftonline\.com|login\.live\.com|appleid\.apple\.com|auth0\.com|okta\.com|paypal\.com|checkout\.stripe\.com)$/i;
  const POPUNDER_URL_RE = /(?:popads|popcash|propellerads|adsterra|exoclick|trafficjunky|juicyads|doubleclick\.net\/pcs|clickadu|hilltopads|adcash)/i;

  let lastGesture = {
    timestamp: 0,
    isExplicitControl: false,
    openedCount: 0,
  };

  function isLegitimateInteractiveTarget(target) {
    if (!(target instanceof Element)) return false;
    const control = target.closest('a[href], button, [role="button"], input[type="submit"], input[type="button"], summary');
    if (!control) return false;

    const rect = control.getBoundingClientRect();
    const area = rect.width * rect.height;
    const viewportArea = Math.max(1, window.innerWidth * window.innerHeight);
    // Transparent full-page click-hijack overlays cover most of the viewport
    if (area > viewportArea * 0.6) return false;

    if (control.tagName === 'A') {
      const href = control.getAttribute('href') || '';
      if (!href || href === '#' || href.startsWith('javascript:')) return false;
    }
    return true;
  }

  document.addEventListener('pointerdown', (event) => {
    if (!event.isTrusted) return;
    lastGesture = {
      timestamp: Date.now(),
      isExplicitControl: isLegitimateInteractiveTarget(event.target),
      openedCount: 0,
    };
  }, true);

  document.addEventListener('keydown', (event) => {
    if (!event.isTrusted) return;
    if (event.key === 'Enter' || event.key === ' ') {
      lastGesture = {
        timestamp: Date.now(),
        isExplicitControl: isLegitimateInteractiveTarget(event.target),
        openedCount: 0,
      };
    }
  }, true);

  function createDummyWindow(url) {
    return {
      closed: false,
      opener: null,
      name: '',
      location: {
        href: url,
        assign() {},
        replace() {},
      },
      focus() {},
      blur() {},
      close() {
        this.closed = true;
      },
      postMessage() {},
    };
  }

  function isAllowedDestination(rawUrl) {
    if (!rawUrl || rawUrl === 'about:blank' || rawUrl.startsWith('javascript:')) {
      return false;
    }
    try {
      const parsed = new URL(rawUrl, location.href);
      if (parsed.origin === location.origin) return true;
      if (TRUSTED_AUTH_HOST_RE.test(parsed.hostname)) return true;
      if (POPUNDER_URL_RE.test(parsed.href)) return false;
      return null; // Unknown cross-origin
    } catch {
      return false;
    }
  }

  function shouldAllowWindowOpen(rawUrl) {
    if (!guardActive || !popupBlockerEnabled) return true;

    const destTrust = isAllowedDestination(rawUrl);
    if (destTrust === true) return true;

    const elapsed = Date.now() - lastGesture.timestamp;
    if (elapsed > 1200) return false;
    if (lastGesture.openedCount >= 1) return false;
    if (destTrust === false) return false;
    if (!lastGesture.isExplicitControl) return false;

    return true;
  }

  const nativeWindowOpen = window.open.bind(window);
  window.open = function patchedWindowOpen(url = '', target = '_blank', features = '') {
    if (!shouldAllowWindowOpen(url)) {
      lastGesture.openedCount += 1;
      let resolvedUrl = String(url || 'about:blank');
      try {
        resolvedUrl = new URL(resolvedUrl, location.href).toString();
      } catch {
        // Keep string
      }
      window.dispatchEvent(
        new CustomEvent('__shadowBlockerClientBlock', {
          detail: { category: 'popups', url: resolvedUrl },
        }),
      );
      return createDummyWindow(resolvedUrl);
    }

    lastGesture.openedCount += 1;
    return nativeWindowOpen(url, target, features);
  };

  window.addEventListener('__shadowBlockerPageConfig', (event) => {
    const cfg = event?.detail;
    if (!cfg || typeof cfg !== 'object') return;
    if (typeof cfg.active === 'boolean') guardActive = cfg.active;
    if (typeof cfg.popupBlocker === 'boolean') popupBlockerEnabled = cfg.popupBlocker;
  });
})();
