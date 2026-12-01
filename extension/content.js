// Signal to the TunnelSnap web app that the CORS-free localhost relay extension is installed
document.documentElement.dataset.tunnelsnapExtension = '1.0.0';
window.dispatchEvent(new CustomEvent('tunnelsnap-extension-ready', { detail: { version: '1.0.0' } }));

window.addEventListener('message', (event) => {
  if (event.source !== window || !event.data || event.data.type !== 'TUNNELSNAP_EXT_FETCH') {
    return;
  }

  const { requestId, payload } = event.data;
  chrome.runtime.sendMessage({ type: 'TUNNELSNAP_RELAY_FETCH', payload }, (response) => {
    const err = chrome.runtime.lastError;
    window.postMessage(
      {
        type: 'TUNNELSNAP_EXT_RESPONSE',
        requestId,
        response: err ? { ok: false, error: err.message } : response
      },
      '*'
    );
  });
});
