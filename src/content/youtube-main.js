(() => {
  if (window.__shadowBlockerYtMainActive) return;
  window.__shadowBlockerYtMainActive = true;

  let ytEnabled = true;

  const AD_PLAYER_KEYS = [
    'adPlacements',
    'playerAds',
    'adSlots',
    'adBreakHeartbeatParams',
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
  ];

  const AD_MARKER_HINT_RE = /adPlacements|playerAds|adSlots|adBreakHeartbeatParams|adSlotRenderer|promotedSparkles|promotedVideoRenderer|searchPyvRenderer|bannerPromoRenderer|statementBannerRenderer|inFeedAdLayoutRenderer/;
  const YT_API_PATH_RE = /\/youtubei\/v1\/(?:player|next|browse|search|get_watch)/;

  const prunedRoots = new WeakSet();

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

  const nativeJsonParse = JSON.parse;
  JSON.parse = function patchedJsonParse(text, reviver) {
    const parsed = nativeJsonParse.call(this, text, reviver);
    if (ytEnabled && typeof text === 'string' && AD_MARKER_HINT_RE.test(text)) {
      return pruneYouTubePayload(parsed);
    }
    return parsed;
  };

  trapGlobalPayload('ytInitialPlayerResponse');
  trapGlobalPayload('ytInitialData');
  trapGlobalPayload('ytplayer', pruneYtPlayerObject);

  if (typeof window.fetch === 'function' && typeof Response !== 'undefined') {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async function patchedFetch(input, init) {
      const response = await nativeFetch(input, init);
      if (!ytEnabled) return response;

      const reqUrl = typeof input === 'string' ? input : (input?.url || response.url || '');
      if (!YT_API_PATH_RE.test(reqUrl)) {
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
          Object.defineProperty(rewritten, 'url', { value: response.url || reqUrl });
        } catch {
          // Non-configurable in some environments
        }
        return rewritten;
      } catch {
        return response;
      }
    };
  }

  if (typeof Response !== 'undefined' && Response.prototype) {
    const nativeJson = Response.prototype.json;
    Response.prototype.json = function patchedResponseJson() {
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
              data.contents)
          ) {
            return pruneYouTubePayload(data);
          }
          return data;
        });
      }
      return promise;
    };

    const nativeText = Response.prototype.text;
    Response.prototype.text = function patchedResponseText() {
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

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('__shadowBlockerYtConfig', (event) => {
      if (event?.detail && typeof event.detail.enabled === 'boolean') {
        ytEnabled = event.detail.enabled;
      }
    });
  }
})();
