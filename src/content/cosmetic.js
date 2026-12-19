(() => {
  if (!/^https?:$/i.test(location.protocol) || !location.hostname) {
    return;
  }

  const STYLE_ID = 'shadow-blocker-cosmetic-domain';
  const STYLE_RULES_ID = 'shadow-blocker-cosmetic-styles';
  const CUSTOM_STYLE_ID = 'shadow-blocker-cosmetic-custom';
  const DISTRACTION_STYLE_ID = 'shadow-blocker-distractions';
  const FLOATING_VIDEO_STYLE_ID = 'shadow-blocker-floating-videos';

  const COOKIE_MODAL_PROBE_SELECTOR = [
    '#onetrust-consent-sdk',
    '#CybotCookiebotDialog',
    '.qc-cmp2-container',
    '.fc-consent-root',
    '#didomi-host',
    '.truste_overlay',
  ].join(',');

  const DISTRACTION_SELECTORS = [
    '.smartbanner',
    '.smart-banner',
    '[id*="open-in-app" i]',
    '[class*="open-in-app" i]',
    '#_hj_feedback_container',
    '.hj-widget',
    '.fb_dialog',
    '[id*="newsletter-modal" i]',
    '[class*="newsletter-popup" i]',
  ];

  const FLOATING_VIDEO_SELECTORS = [
    '.jw-flag-floating .jw-wrapper',
    '.jw-flag-floating',
    '.vjs-floating',
    '[class*="floating-video" i]',
    '[id*="floating-video" i]',
    '[class*="floating-player" i]',
    '[id*="floating-player" i]',
    '[class*="sticky-video" i]',
    '[id*="sticky-video" i]',
    '[class*="sticky-player" i]',
    '[data-floating-player="true"]',
  ];

  function attachStyle(id, cssText) {
    if (!cssText) return;

    const mount = () => {
      const target = document.head || document.documentElement;
      if (!target) return false;
      let style = document.getElementById(id);
      if (!style) {
        style = document.createElement('style');
        style.id = id;
        target.appendChild(style);
      }
      style.textContent = cssText;
      return true;
    };

    if (mount()) return;

    const observer = new MutationObserver(() => {
      if (mount()) {
        observer.disconnect();
      }
    });
    observer.observe(document, { childList: true, subtree: true });
  }

  function buildHideCss(selectors) {
    return selectors
      .filter((sel) => typeof sel === 'string' && sel.trim().length > 0)
      .map((sel) => `${sel}{display:none!important;visibility:hidden!important}`)
      .join('\n');
  }

  function unlockScrollIfHiddenCookieWall() {
    if (window.top !== window || !document.body) return;
    const hiddenCmp = document.querySelector(COOKIE_MODAL_PROBE_SELECTOR);
    if (!hiddenCmp) return;
    const cmpStyle = getComputedStyle(hiddenCmp);
    if (cmpStyle.display !== 'none') return;

    const visibleDialog = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')]
      .some((el) => getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden');
    if (visibleDialog) return;

    for (const el of [document.documentElement, document.body]) {
      const style = getComputedStyle(el);
      if (style.overflow === 'hidden' || style.overflowY === 'hidden') {
        el.style.setProperty('overflow', 'auto', 'important');
        el.style.setProperty('overflow-y', 'auto', 'important');
      }
    }
  }

  chrome.runtime.sendMessage(
    { type: 'GET_COSMETIC_RULES', hostname: location.hostname },
    (response) => {
      if (chrome.runtime.lastError || !response?.ok) {
        return;
      }

      window.dispatchEvent(
        new CustomEvent('__shadowBlockerPageConfig', {
          detail: {
            active: Boolean(response.active),
            popupBlocker: response.popupBlocker !== false,
            blockNotifications: response.blockNotifications !== false,
            distractionControl: response.distractionControl !== false,
            unwrapBounceLinks: response.unwrapBounceLinks !== false,
          },
        }),
      );

      if (!response.active) {
        return;
      }

      if (Array.isArray(response.selectors) && response.selectors.length > 0) {
        attachStyle(STYLE_ID, buildHideCss(response.selectors));
      }

      if (Array.isArray(response.styleRules) && response.styleRules.length > 0) {
        const cssText = response.styleRules
          .filter((r) => r?.selector && r?.cssText)
          .map((r) => `${r.selector}{${r.cssText}}`)
          .join('\n');
        attachStyle(STYLE_RULES_ID, cssText);
      }

      if (response.distractionControl) {
        attachStyle(DISTRACTION_STYLE_ID, buildHideCss(DISTRACTION_SELECTORS));
      }

      if (response.blockFloatingVideos) {
        attachStyle(FLOATING_VIDEO_STYLE_ID, buildHideCss(FLOATING_VIDEO_SELECTORS));
      }

      if (response.unlockCookieScroll) {
        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', () => {
            setTimeout(unlockScrollIfHiddenCookieWall, 350);
          }, { once: true });
        } else {
          setTimeout(unlockScrollIfHiddenCookieWall, 350);
        }
      }
    },
  );

  window.addEventListener('__shadowBlockerClientBlock', (event) => {
    const detail = event?.detail;
    if (!detail?.url) return;
    chrome.runtime.sendMessage({
      type: 'RECORD_CLIENT_BLOCK',
      category: detail.category || 'popups',
      url: detail.url,
    });
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'APPLY_COSMETIC_SELECTOR' && message.selector) {
      const existing = document.getElementById(CUSTOM_STYLE_ID)?.textContent ?? '';
      const nextRule = `${message.selector}{display:none!important;visibility:hidden!important}`;
      attachStyle(CUSTOM_STYLE_ID, existing ? `${existing}\n${nextRule}` : nextRule);
    }
  });
})();
