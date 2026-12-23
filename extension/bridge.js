(() => {
  if (window !== window.top || !globalThis.AUMS_UI_ORIGINS.includes(location.origin)) return;
  window.addEventListener('message', (event) => {
    const data = event.data;
    if (event.source !== window || event.origin !== location.origin || data?.channel !== 'aums-ui:myamrita:request' || typeof data.id !== 'string') return;
    try {
      chrome.runtime.sendMessage(data.message, (response) => {
        window.postMessage({ channel: 'aums-ui:myamrita:response', id: data.id,
          response: chrome.runtime.lastError ? undefined : response }, location.origin);
      });
    } catch { /* Extension was disabled or updated: reload the app tab. */ }
  });
})();