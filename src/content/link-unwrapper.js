(() => {
  if (window.__shadowBlockerLinkUnwrapperActive) return;
  window.__shadowBlockerLinkUnwrapperActive = true;

  let active = true;
  let unwrapEnabled = true;

  const BOUNCE_PATTERNS = [
    {
      hostRe: /^(?:www\.)?google\.[a-z.]+$/i,
      path: '/url',
      params: ['q', 'url'],
    },
    {
      hostRe: /^(?:l|lm)\.facebook\.com$/i,
      path: '/l.php',
      params: ['u'],
    },
    {
      hostRe: /^l\.instagram\.com$/i,
      path: '/',
      params: ['u'],
    },
    {
      hostRe: /^out\.reddit\.com$/i,
      path: null,
      params: ['url'],
    },
    {
      hostRe: /^(?:www\.)?youtube\.com$/i,
      path: '/redirect',
      params: ['q'],
    },
    {
      hostRe: /\.safelinks\.protection\.outlook\.com$/i,
      path: null,
      params: ['url'],
    },
    {
      hostRe: /^steamcommunity\.com$/i,
      path: '/linkfilter/',
      params: ['url', 'u'],
    },
  ];

  function unwrapBounceUrl(rawHref) {
    if (!rawHref || typeof rawHref !== 'string') return null;
    let parsed;
    try {
      parsed = new URL(rawHref, location.href);
    } catch {
      return null;
    }

    for (const rule of BOUNCE_PATTERNS) {
      if (!rule.hostRe.test(parsed.hostname)) continue;
      if (rule.path && !parsed.pathname.startsWith(rule.path)) continue;

      for (const key of rule.params) {
        const candidate = parsed.searchParams.get(key);
        if (!candidate) continue;
        try {
          const target = new URL(candidate);
          if (target.protocol === 'http:' || target.protocol === 'https:') {
            return target.toString();
          }
        } catch {
          // Invalid nested URL
        }
      }
    }
    return null;
  }

  function cleanAnchor(event) {
    if (!active) return;
    const target = event.target;
    const anchor = target?.closest?.('a[href]');
    if (!anchor) return;

    if (anchor.hasAttribute('ping')) {
      anchor.removeAttribute('ping');
    }
    if (anchor.hasAttribute('data-saferedirecturl')) {
      anchor.removeAttribute('data-saferedirecturl');
    }

    if (unwrapEnabled) {
      const unwrapped = unwrapBounceUrl(anchor.href);
      if (unwrapped && unwrapped !== anchor.href) {
        anchor.href = unwrapped;
      }
    }
  }

  document.addEventListener('pointerdown', cleanAnchor, true);
  document.addEventListener('click', cleanAnchor, true);
  document.addEventListener('auxclick', cleanAnchor, true);

  window.addEventListener('__shadowBlockerPageConfig', (event) => {
    const cfg = event?.detail;
    if (!cfg || typeof cfg !== 'object') return;
    if (typeof cfg.active === 'boolean') active = cfg.active;
    if (typeof cfg.unwrapBounceLinks === 'boolean') unwrapEnabled = cfg.unwrapBounceLinks;
  });
})();
