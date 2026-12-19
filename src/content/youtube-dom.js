(() => {
  if (window.__shadowBlockerYtDomActive) return;
  window.__shadowBlockerYtDomActive = true;

  const YT_STYLE_ID = 'shadow-blocker-youtube-css';
  const YT_HIDE_CSS = [
    'ytd-ad-slot-renderer',
    'ytd-in-feed-ad-layout-renderer',
    'ytd-promoted-sparkles-web-renderer',
    'ytd-promoted-sparkles-text-search-renderer',
    'ytd-promoted-video-renderer',
    'ytd-display-ad-renderer',
    'ytd-banner-promo-renderer',
    'ytd-statement-banner-renderer',
    'ytd-player-legacy-desktop-watch-ads-renderer',
    'ytd-companion-slot-renderer',
    'ytd-action-companion-ad-renderer',
    'ytd-search-pyv-renderer',
    'ytd-merch-shelf-renderer',
    'ytd-enforcement-message-view-model',
    'tp-yt-paper-dialog:has(ytd-enforcement-message-view-model)',
    'ad-slot-renderer',
    'ytm-companion-ad-renderer',
    'ytm-promoted-sparkles-web-renderer',
    '#masthead-ad',
    '#player-ads',
    '#shopping-timely-shelf',
    'ytd-rich-item-renderer:has(ytd-ad-slot-renderer)',
    'ytd-rich-item-renderer:has(ad-badge-view-model)',
    'ytd-rich-section-renderer:has(ytd-ad-slot-renderer)',
    'ytd-video-renderer:has(ytd-ad-slot-renderer)',
    'ytd-video-renderer:has(ad-badge-view-model)',
    'ytd-compact-video-renderer:has(ytd-ad-slot-renderer)',
    'ytd-compact-video-renderer:has(ad-badge-view-model)',
    'ytd-grid-video-renderer:has(ad-badge-view-model)',
    'ytd-reel-video-renderer:has(ytd-ad-slot-renderer)',
    'ytm-rich-item-renderer:has(ad-slot-renderer)',
    'ytm-rich-item-renderer:has(ad-badge-view-model)',
    '.ytp-ad-overlay-container',
    '.ytp-ad-text-overlay',
    '.ytp-ad-image-overlay',
    '.ytp-featured-product',
  ].map((sel) => `${sel}{display:none!important;visibility:hidden!important}`).join('\n');

  const SPONSORED_CARD_SELECTOR = [
    'ytd-rich-item-renderer',
    'ytd-video-renderer',
    'ytd-compact-video-renderer',
    'ytd-grid-video-renderer',
    'ytm-video-with-context-renderer',
  ].join(',');

  const SKIP_BUTTON_SELECTORS = [
    '.ytp-skip-ad-button',
    '.ytp-skip-ad-button-modern',
    '.ytp-ad-skip-button',
    '.ytp-ad-skip-button-modern',
    '.ytp-ad-skip-button-container button',
    '[id^="skip-button:"] button',
    'button[class*="skip-ad"]',
    'button[class*="ad-skip"]',
    '.ytp-skip-ad-button__text',
    'button[aria-label^="Skip"]',
    'button[aria-label*="Skip ad"]',
  ];

  const MEDIA_AD_EVENTS = ['loadedmetadata', 'durationchange', 'canplay', 'playing', 'timeupdate'];

  let active = true;
  let autoSkipEnabled = true;
  let previousState = null; // { muted, playbackRate }
  let adPollTimer = null;
  let sweepScheduled = false;

  function injectYtStyles() {
    const mount = () => {
      if (!active) return true;
      const target = document.head || document.documentElement;
      if (!target) return false;
      let style = document.getElementById(YT_STYLE_ID);
      if (!style) {
        style = document.createElement('style');
        style.id = YT_STYLE_ID;
        target.appendChild(style);
      }
      style.textContent = YT_HIDE_CSS;
      return true;
    };

    if (mount()) return;
    const obs = new MutationObserver(() => {
      if (mount()) obs.disconnect();
    });
    obs.observe(document, { childList: true, subtree: true });
  }

  function findVisibleSkipButton() {
    for (const selector of SKIP_BUTTON_SELECTORS) {
      const candidates = document.querySelectorAll(selector);
      for (const el of candidates) {
        if (!(el instanceof HTMLElement)) continue;
        const btn = el.closest('button') || el;
        const style = getComputedStyle(btn);
        if (style.display !== 'none' && style.visibility !== 'hidden' && btn.offsetParent !== null) {
          return btn;
        }
      }
    }
    return null;
  }

  function triggerSkipClick(btn) {
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
      btn.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    }
    if (typeof btn.click === 'function') {
      btn.click();
    }
  }

  function stopAdPoll() {
    if (adPollTimer !== null) {
      clearInterval(adPollTimer);
      adPollTimer = null;
    }
  }

  function dismissEnforcementOverlay() {
    const enforcement = document.querySelector('ytd-enforcement-message-view-model');
    if (!enforcement) return;

    const dialog = enforcement.closest('tp-yt-paper-dialog');
    if (dialog) {
      dialog.remove();
    } else {
      enforcement.remove();
    }

    const backdrop = document.querySelector('tp-yt-iron-overlay-backdrop');
    if (backdrop && !document.querySelector('tp-yt-paper-dialog[aria-hidden="false"]')) {
      backdrop.remove();
    }

    const video = document.querySelector('#movie_player video.html5-main-video, video.html5-main-video');
    if (video instanceof HTMLVideoElement && video.paused) {
      video.play().catch(() => {});
    }
  }

  function handlePlayerAdFallback() {
    if (!active) return;
    const player = document.querySelector('.html5-video-player');
    const video = player?.querySelector('video.html5-main-video') || document.querySelector('video');
    if (!player || !video) return;

    const adActive =
      player.classList.contains('ad-showing') ||
      player.classList.contains('ad-interrupting') ||
      Boolean(document.querySelector('.ytp-ad-player-overlay, .ytp-ad-player-overlay-layout'));

    if (adActive) {
      if (previousState === null) {
        previousState = {
          muted: video.muted,
          playbackRate: video.playbackRate || 1,
        };
      }
      video.muted = true;

      const skipBtn = findVisibleSkipButton();
      if (autoSkipEnabled && skipBtn) {
        triggerSkipClick(skipBtn);
      }

      if (autoSkipEnabled) {
        // Keep muted ad advancing cleanly without seeking past unbuffered MSE data
        for (const rate of [16, 8, 4]) {
          try {
            video.playbackRate = rate;
            break;
          } catch {
            // Try next supported rate
          }
        }
        if (video.paused) {
          video.play().catch(() => {});
        }

        let seekableEnd = 0;
        try {
          if (video.seekable && video.seekable.length > 0) {
            seekableEnd = video.seekable.end(video.seekable.length - 1);
          }
        } catch {
          seekableEnd = 0;
        }

        if (
          video.readyState >= 2 &&
          Number.isFinite(video.duration) &&
          video.duration > 0 &&
          seekableEnd > video.currentTime + 0.35
        ) {
          const safeTarget = Math.min(
            Math.max(0, video.duration - 0.1),
            Math.max(0, seekableEnd - 0.05),
          );
          if (safeTarget > video.currentTime + 0.35) {
            try {
              video.currentTime = safeTarget;
            } catch {
              // Ignore while media buffers settle
            }
          }
        }
      }

      if (adPollTimer === null) {
        adPollTimer = setInterval(handlePlayerAdFallback, 150);
      }
    } else {
      stopAdPoll();
      if (previousState !== null) {
        video.muted = previousState.muted;
        try {
          video.playbackRate = previousState.playbackRate;
        } catch {
          // Ignore
        }
        previousState = null;
      }
    }
  }

  function hideSponsoredBadgeCards() {
    if (!active) return;
    const badges = document.querySelectorAll('badge-shape, .ytd-badge-supported-renderer, .badge-style-type-ad');
    for (const badge of badges) {
      const label = badge.textContent?.trim().toLowerCase();
      if (label === 'sponsored' || label === 'ad') {
        const card = badge.closest(SPONSORED_CARD_SELECTOR);
        if (card instanceof HTMLElement && card.style.display !== 'none') {
          card.style.setProperty('display', 'none', 'important');
        }
      }
    }
  }

  function scheduleSweep() {
    if (!active || sweepScheduled) return;
    sweepScheduled = true;
    queueMicrotask(() => {
      sweepScheduled = false;
      dismissEnforcementOverlay();
      handlePlayerAdFallback();
      hideSponsoredBadgeCards();
    });
  }

  const domObserver = new MutationObserver(scheduleSweep);

  function shutdownYouTubeBlocking() {
    active = false;
    stopAdPoll();
    domObserver.disconnect();
    document.getElementById(YT_STYLE_ID)?.remove();
    window.dispatchEvent(new CustomEvent('__shadowBlockerYtConfig', { detail: { enabled: false } }));
  }

  chrome.runtime.sendMessage(
    { type: 'GET_COSMETIC_RULES', hostname: location.hostname },
    (response) => {
      if (chrome.runtime.lastError || !response?.ok) return;
      autoSkipEnabled = response.youtubeAutoSkip !== false;
      window.dispatchEvent(
        new CustomEvent('__shadowBlockerYtConfig', {
          detail: {
            enabled: Boolean(response.active && response.youtubeShield),
            autoSkip: autoSkipEnabled,
            ytHints: response.ytHints ?? null,
          },
        }),
      );
      if (!response.active || !response.youtubeShield) {
        shutdownYouTubeBlocking();
      }
    },
  );

  injectYtStyles();

  for (const eventName of MEDIA_AD_EVENTS) {
    document.addEventListener(eventName, (event) => {
      if (active && event.target instanceof HTMLVideoElement) {
        handlePlayerAdFallback();
      }
    }, true);
  }

  window.addEventListener('yt-navigate-finish', scheduleSweep);

  const startObserving = () => {
    if (!active) return;
    const root = document.documentElement || document.body;
    if (!root) return;
    domObserver.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'disabled'],
    });
    scheduleSweep();
  };

  if (document.documentElement) {
    startObserving();
  } else {
    document.addEventListener('DOMContentLoaded', startObserving, { once: true });
  }
})();
