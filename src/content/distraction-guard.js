(() => {
  if (window.__shadowBlockerDistractionGuardActive) return;
  window.__shadowBlockerDistractionGuardActive = true;

  let guardActive = true;
  let blockNotifications = true;

  if (typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function') {
    const nativeRequestPermission = Notification.requestPermission.bind(Notification);
    Notification.requestPermission = function patchedRequestPermission(deprecatedCallback) {
      if (guardActive && blockNotifications && Notification.permission !== 'granted') {
        if (typeof deprecatedCallback === 'function') {
          try {
            deprecatedCallback('denied');
          } catch {
            // Ignore callback error
          }
        }
        return Promise.resolve('denied');
      }
      return nativeRequestPermission(deprecatedCallback);
    };
  }

  window.addEventListener('__shadowBlockerPageConfig', (event) => {
    const cfg = event?.detail;
    if (!cfg || typeof cfg !== 'object') return;
    if (typeof cfg.active === 'boolean') guardActive = cfg.active;
    if (typeof cfg.blockNotifications === 'boolean') blockNotifications = cfg.blockNotifications;
  });
})();
