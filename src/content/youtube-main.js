(() => {
  if (window.__shadowBlockerYtMainActive) return;
  window.__shadowBlockerYtMainActive = true;

  let ytEnabled = true;
  let ytAutoSkip = true;
  let nanoTimerHint = { minDelayMs: 15000, maxDelayMs: 20000, factor: 0.001 };

  const AD_PLAYER_KEYS = [
    'adPlacements',
    'playerAds',
    'adSlots',
    'adBreakHeartbeatParams',
    'enforcementMessageViewModel',
    'adBlockMessageRenderer',
  ];

  const AD_RENDERER_KEYS = [
    'adSlotRenderer',
    'inFeedAdLayoutRenderer',
    'promotedSparklesWebRenderer',
    'promotedSparklesTextSearchRenderer',
    'promotedVideoRenderer',
    'searchPyvRenderer',
    'statementBannerRenderer',
    'bannerPromoRenderer',
    'displayAdRenderer',
    'companionAdRenderer',
    'actionCompanionAdRenderer',
    'playerLegacyDesktopWatchAdsRenderer',
    'enforcementMessageViewModel',
    'adBlockMessageRenderer',
  ];

  const AD_MARKER_HINT_RE = /adPlacements|playerAds|adSlots|adBreakHeartbeatParams|enforcementMessageViewModel|adBlockMessageRenderer|adSlotRenderer|promotedSparkles|promotedVideoRenderer|searchPyvRenderer|bannerPromoRenderer|statementBannerRenderer|inFeedAdLayoutRenderer/;
  const YT_API_PATH_RE = /\/(?:youtubei\/v1\/(?:player|next|browse|search|get_watch|resolve_url|reel\/reel_item_watch)|(?:watch|playlist)(?:\?|$))/;
  const YT_BAIT_OR_TELEMETRY_RE = /(?:doubleclick\.net|googlesyndication\.com|googleadservices\.com|\/pagead\/|\/get_midroll_info|\/api\/stats\/(?:ads|qoe)|\/pcs\/activeview|\/ptracking|\/youtubei\/v1\/player\/ad_break|\/instream\/ad_status\.js)/i;

  const prunedRoots = new WeakSet();
  const maskedToString = new WeakMap();
  const nativeFnToString = Function.prototype.toString;

  function maskAsNative(wrapperFn, nativeFn) {
    if (typeof wrapperFn !== 'function' || typeof nativeFn !== 'function') {
      return wrapperFn;
    }
    try {
      maskedToString.set(wrapperFn, nativeFnToString.call(nativeFn));
      if (nativeFn.name) {
        Object.defineProperty(wrapperFn, 'name', { value: nativeFn.name, configurable: true });
      }
      if (typeof nativeFn.length === 'number') {
        Object.defineProperty(wrapperFn, 'length', { value: nativeFn.length, configurable: true });
      }
    } catch {
      // Ignore if non-configurable
    }
    return wrapperFn;
  }

  const patchedFnToString = function toString() {
    if (maskedToString.has(this)) {
      return maskedToString.get(this);
    }
    return nativeFnToString.call(this);
  };
  maskedToString.set(patchedFnToString, nativeFnToString.call(nativeFnToString));
  try {
    Function.prototype.toString = patchedFnToString;
  } catch {
    // Ignore if frozen
  }

  // Ensure DoubleClick ad_status canary checks see ads as active
  if (typeof window.google_ad_status === 'undefined') {
    window.google_ad_status = 1;
  }
  if (typeof window.yt_ad_status === 'undefined') {
    window.yt_ad_status = 1;
  }

  function isSponsoredItem(item) {
    if (!item || typeof item !== 'object') return false;
    for (let i = 0; i < AD_RENDERER_KEYS.length; i += 1) {
      if (Object.prototype.hasOwnProperty.call(item, AD_RENDERER_KEYS[i])) {
        return true;
      }
    }
    if (item.richItemRenderer?.content?.adSlotRenderer) return true;
    if (item.richSectionRenderer?.content?.adSlotRenderer) return true;
    if (item.richSectionRenderer?.content?.statementBannerRenderer) return true;
    if (item.richSectionRenderer?.content?.bannerPromoRenderer) return true;
    if (item.reelVideoRenderer?.adSlotRenderer) return true;
    return false;
  }

  function pruneYouTubePayload(root) {
    if (!ytEnabled || !root || typeof root !== 'object' || prunedRoots.has(root)) {
      return root;
    }

    const seen = new WeakSet();
    const stack = [root];

    while (stack.length > 0) {
      const curr = stack.pop();
      if (!curr || typeof curr !== 'object' || seen.has(curr)) continue;
      seen.add(curr);

      if (Array.isArray(curr)) {
        for (let i = curr.length - 1; i >= 0; i -= 1) {
          const item = curr[i];
          if (isSponsoredItem(item)) {
            curr.splice(i, 1);
          } else if (item && typeof item === 'object') {
            stack.push(item);
          }
        }
        continue;
      }

      for (let i = 0; i < AD_PLAYER_KEYS.length; i += 1) {
        const key = AD_PLAYER_KEYS[i];
        if (Object.prototype.hasOwnProperty.call(curr, key)) {
          delete curr[key];
        }
      }

      const keys = Object.keys(curr);
      for (let i = 0; i < keys.length; i += 1) {
        const val = curr[keys[i]];
        if (val && typeof val === 'object') {
          stack.push(val);
        }
      }
    }

    prunedRoots.add(root);
    return root;
  }

  function pruneYtPlayerObject(ytp) {
    if (!ytEnabled || !ytp || typeof ytp !== 'object') return ytp;
    if (ytp.bootstrapPlayerResponse && typeof ytp.bootstrapPlayerResponse === 'object') {
      pruneYouTubePayload(ytp.bootstrapPlayerResponse);
    }
    const args = ytp.config?.args;
    if (args && typeof args === 'object') {
      if (args.raw_player_response && typeof args.raw_player_response === 'object') {
        pruneYouTubePayload(args.raw_player_response);
      }
      if (typeof args.player_response === 'string' && AD_MARKER_HINT_RE.test(args.player_response)) {
        try {
          args.player_response = JSON.stringify(pruneYouTubePayload(nativeJsonParse(args.player_response)));
        } catch {
          // Leave untouched if unparseable
        }
      }
    }
    return ytp;
  }

  function trapGlobalPayload(propName, transformFn = pruneYouTubePayload) {
    let current = Object.prototype.hasOwnProperty.call(window, propName)
      ? transformFn(window[propName])
      : undefined;

    try {
      Object.defineProperty(window, propName, {
        configurable: true,
        enumerable: true,
        get() {
          return current;
        },
        set(val) {
          current = transformFn(val);
        },
      });
    } catch {
      // Ignore if host page froze property
    }
  }

  function createSyntheticResponse(reqUrl) {
    const isScript = /\.js(?:$|\?)/i.test(reqUrl);
    const body = isScript ? 'window.google_ad_status=1;' : '{}';
    const contentType = isScript ? 'application/javascript' : 'application/json';
    const res = new Response(body, {
      status: 200,
      statusText: 'OK',
      headers: { 'Content-Type': contentType },
    });
    try {
      Object.defineProperty(res, 'url', { value: reqUrl, configurable: true });
    } catch {
      // Ignore
    }
    return res;
  }

  const nativeJsonParse = JSON.parse;
  const patchedJsonParse = function parse(text, reviver) {
    const parsed = nativeJsonParse.call(this, text, reviver);
    if (ytEnabled && typeof text === 'string' && AD_MARKER_HINT_RE.test(text)) {
      return pruneYouTubePayload(parsed);
    }
    return parsed;
  };
  JSON.parse = maskAsNative(patchedJsonParse, nativeJsonParse);

  trapGlobalPayload('ytInitialPlayerResponse');
  trapGlobalPayload('ytInitialData');
  trapGlobalPayload('ytplayer', pruneYtPlayerObject);

  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    const nativeSendBeacon = navigator.sendBeacon.bind(navigator);
    const patchedSendBeacon = function sendBeacon(url, data) {
      if (ytEnabled && typeof url === 'string' && YT_BAIT_OR_TELEMETRY_RE.test(url)) {
        return true;
      }
      return nativeSendBeacon(url, data);
    };
    try {
      navigator.sendBeacon = maskAsNative(patchedSendBeacon, navigator.sendBeacon);
    } catch {
      // Ignore if read-only
    }
  }

  if (typeof window.fetch === 'function' && typeof Response !== 'undefined') {
    const nativeFetch = window.fetch.bind(window);
    const patchedFetch = async function fetch(input, init) {
      const reqUrl = typeof input === 'string' ? input : (input?.url || '');
      if (ytEnabled && reqUrl && YT_BAIT_OR_TELEMETRY_RE.test(reqUrl)) {
        return createSyntheticResponse(reqUrl);
      }

      const response = await nativeFetch(input, init);
      if (!ytEnabled) return response;

      const resolvedUrl = reqUrl || response.url || '';
      if (!YT_API_PATH_RE.test(resolvedUrl)) {
        return response;
      }

      const contentType = response.headers?.get?.('content-type') || '';
      if (!contentType.includes('application/json')) {
        return response;
      }

      try {
        const cloned = response.clone();
        const rawText = await cloned.text();
        if (!rawText || !AD_MARKER_HINT_RE.test(rawText)) {
          return response;
        }
        const cleaned = pruneYouTubePayload(nativeJsonParse(rawText));
        const rewritten = new Response(JSON.stringify(cleaned), {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
        try {
          Object.defineProperty(rewritten, 'url', { value: response.url || resolvedUrl, configurable: true });
        } catch {
          // Non-configurable in some environments
        }
        return rewritten;
      } catch {
        return response;
      }
    };
    window.fetch = maskAsNative(patchedFetch, window.fetch);
  }

  if (typeof Response !== 'undefined' && Response.prototype) {
    const nativeJson = Response.prototype.json;
    const patchedResponseJson = function json() {
      const url = this.url || '';
      const promise = nativeJson.call(this);
      if (!ytEnabled) return promise;

      if (YT_API_PATH_RE.test(url) || !url) {
        return promise.then((data) => {
          if (
            data &&
            typeof data === 'object' &&
            (YT_API_PATH_RE.test(url) ||
              data.adPlacements ||
              data.playerAds ||
              data.adSlots ||
              data.enforcementMessageViewModel ||
              data.contents)
          ) {
            return pruneYouTubePayload(data);
          }
          return data;
        });
      }
      return promise;
    };
    Response.prototype.json = maskAsNative(patchedResponseJson, nativeJson);

    const nativeText = Response.prototype.text;
    const patchedResponseText = function text() {
      const url = this.url || '';
      const promise = nativeText.call(this);
      if (!ytEnabled || !YT_API_PATH_RE.test(url)) {
        return promise;
      }
      return promise.then((txt) => {
        if (typeof txt === 'string' && AD_MARKER_HINT_RE.test(txt)) {
          try {
            return JSON.stringify(pruneYouTubePayload(nativeJsonParse(txt)));
          } catch {
            return txt;
          }
        }
        return txt;
      });
    };
    Response.prototype.text = maskAsNative(patchedResponseText, nativeText);
  }

  if (typeof XMLHttpRequest !== 'undefined') {
    const respDesc = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'response');
    if (respDesc?.get) {
      const nativeGet = respDesc.get;
      Object.defineProperty(XMLHttpRequest.prototype, 'response', {
        configurable: true,
        enumerable: respDesc.enumerable,
        get() {
          const val = nativeGet.call(this);
          if (
            ytEnabled &&
            val &&
            typeof val === 'object' &&
            typeof this.responseURL === 'string' &&
            YT_API_PATH_RE.test(this.responseURL)
          ) {
            return pruneYouTubePayload(val);
          }
          return val;
        },
      });
    }

    const textDesc = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'responseText');
    if (textDesc?.get) {
      const nativeTextGet = textDesc.get;
      Object.defineProperty(XMLHttpRequest.prototype, 'responseText', {
        configurable: true,
        enumerable: textDesc.enumerable,
        get() {
          const txt = nativeTextGet.call(this);
          if (
            ytEnabled &&
            typeof txt === 'string' &&
            typeof this.responseURL === 'string' &&
            YT_API_PATH_RE.test(this.responseURL) &&
            AD_MARKER_HINT_RE.test(txt)
          ) {
            try {
              return JSON.stringify(pruneYouTubePayload(nativeJsonParse(txt)));
            } catch {
              return txt;
            }
          }
          return txt;
        },
      });
    }
  }

  // Accelerate YouTube's ~17s ad-fallback stall timers (uAssets nano-stb equivalent)
  if (typeof window.setTimeout === 'function') {
    const nativeSetTimeout = window.setTimeout;
    const patchedSetTimeout = function setTimeout(callback, delay, ...rest) {
      let nextDelay = delay;
      if (
        ytEnabled &&
        typeof nextDelay === 'number' &&
        nextDelay >= nanoTimerHint.minDelayMs &&
        nextDelay <= nanoTimerHint.maxDelayMs
      ) {
        let src = '';
        try {
          src = typeof callback === 'function'
            ? patchedFnToString.call(callback)
            : String(callback ?? '');
        } catch {
          src = '';
        }
        if (/\[native code\]|adBlock|abnormality|adBreak|adSlot|skip/i.test(src)) {
          nextDelay = Math.max(1, Math.round(nextDelay * nanoTimerHint.factor));
        }
      }
      return nativeSetTimeout.call(this, callback, nextDelay, ...rest);
    };
    try {
      window.setTimeout = maskAsNative(patchedSetTimeout, nativeSetTimeout);
    } catch {
      // Ignore if read-only
    }
  }

  let playerRescueTimer = null;

  function tryRescueMainPlayer() {
    if (!ytEnabled || !ytAutoSkip || typeof document === 'undefined') return;
    const player = document.getElementById?.('movie_player');
    if (!player) return;

    let adOngoing = false;
    try {
      const stats = player.getStatsForNerds?.();
      const progress = player.getProgressState?.();
      if (
        stats?.debug_info?.startsWith?.('SSAP, AD') &&
        progress &&
        Number.isFinite(progress.duration) &&
        progress.duration > 0 &&
        progress.current < progress.duration - 0.5
      ) {
        adOngoing = true;
        player.seekTo?.(progress.duration);
        player.playVideo?.();
      }
    } catch {
      // Ignore transient player API errors
    }

    const isAdShowing =
      player.classList?.contains?.('ad-showing') ||
      player.classList?.contains?.('ad-interrupting');
    if (isAdShowing) {
      adOngoing = true;
      try {
        player.skipAd?.();
        player.finishAd?.();
      } catch {
        // Ignore if unsupported
      }
      try {
        const resp = player.getPlayerResponse?.();
        if (resp && (resp.adPlacements || resp.playerAds || resp.adSlots)) {
          pruneYouTubePayload(resp);
        }
      } catch {
        // Ignore
      }
      try {
        const progress = player.getProgressState?.();
        if (
          progress &&
          Number.isFinite(progress.duration) &&
          progress.duration > 0 &&
          progress.current < progress.duration - 0.25 &&
          progress.loaded >= progress.duration - 0.5
        ) {
          player.seekTo?.(progress.duration);
        }
      } catch {
        // Ignore
      }
    }

    if (adOngoing && playerRescueTimer === null && typeof window.setInterval === 'function') {
      playerRescueTimer = window.setInterval(tryRescueMainPlayer, 250);
    } else if (!adOngoing && playerRescueTimer !== null && typeof window.clearInterval === 'function') {
      window.clearInterval(playerRescueTimer);
      playerRescueTimer = null;
    }
  }

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    for (const evt of ['loadedmetadata', 'playing', 'waiting', 'DOMContentLoaded']) {
      document.addEventListener(evt, tryRescueMainPlayer, true);
    }
  }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('yt-navigate-finish', tryRescueMainPlayer);
    window.addEventListener('__shadowBlockerYtConfig', (event) => {
      if (event?.detail && typeof event.detail.enabled === 'boolean') {
        ytEnabled = event.detail.enabled;
      }
      if (event?.detail && typeof event.detail.autoSkip === 'boolean') {
        ytAutoSkip = event.detail.autoSkip;
      }
      const hints = event?.detail?.ytHints;
      if (hints && typeof hints === 'object') {
        if (Array.isArray(hints.extraPruneKeys)) {
          for (const key of hints.extraPruneKeys) {
            if (typeof key === 'string' && !AD_PLAYER_KEYS.includes(key)) {
              AD_PLAYER_KEYS.push(key);
            }
          }
        }
        if (hints.nanoTimerHint && typeof hints.nanoTimerHint === 'object') {
          nanoTimerHint = {
            minDelayMs: Number(hints.nanoTimerHint.minDelayMs) || 15000,
            maxDelayMs: Number(hints.nanoTimerHint.maxDelayMs) || 20000,
            factor: Number(hints.nanoTimerHint.factor) || 0.001,
          };
        }
      }
    });
  }
})();
