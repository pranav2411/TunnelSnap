chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== 'TUNNELSNAP_RELAY_FETCH') {
    return false;
  }

  (async () => {
    try {
      const { url, method, headers, body } = message.payload;
      const fetchOpts = {
        method: method || 'GET',
        headers: headers || {}
      };
      if (body && !['GET', 'HEAD'].includes(fetchOpts.method)) {
        fetchOpts.body = body;
      }

      const resp = await fetch(url, fetchOpts);
      const respHeaders = {};
      resp.headers.forEach((val, key) => {
        respHeaders[key] = val;
      });

      const contentType = resp.headers.get('content-type') || '';
      const isText =
        contentType.includes('text') ||
        contentType.includes('json') ||
        contentType.includes('javascript') ||
        contentType.includes('xml') ||
        contentType.includes('svg');

      let bodyContent;
      let isBase64 = false;

      if (isText) {
        bodyContent = await resp.text();
      } else {
        const buffer = await resp.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        bodyContent = btoa(binary);
        isBase64 = true;
      }

      sendResponse({
        ok: true,
        status: resp.status,
        headers: respHeaders,
        body: bodyContent,
        isBase64
      });
    } catch (err) {
      sendResponse({
        ok: false,
        error: err ? err.message : 'Local fetch failed'
      });
    }
  })();

  return true; // Keep message channel open for async response
});
