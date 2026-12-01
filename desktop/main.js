const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const http = require('http');

const APP_URL = process.env.TUNNELSNAP_APP_URL || 'https://tunnel-snap.vercel.app';

function createWindow() {
  const win = new BrowserWindow({
    width: 1240,
    height: 840,
    minWidth: 900,
    minHeight: 640,
    title: 'TunnelSnap',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  win.loadURL(APP_URL);

  // Open external links (e.g. Google OAuth popups stay inside, external links open in browser)
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://accounts.google.com') || url.startsWith(APP_URL)) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

// CORS-free local HTTP relay handler invoked from preload.js
ipcMain.handle('tunnelsnap-fetch-local', async (_event, payload) => {
  return new Promise((resolve) => {
    try {
      const targetUrl = new URL(payload.url);
      const opts = {
        hostname: targetUrl.hostname || '127.0.0.1',
        port: parseInt(targetUrl.port, 10) || 3000,
        path: targetUrl.pathname + targetUrl.search,
        method: payload.method || 'GET',
        headers: { ...(payload.headers || {}), host: targetUrl.host }
      };
      delete opts.headers['accept-encoding'];
      delete opts.headers['content-length'];

      const req = http.request(opts, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const bodyBuf = Buffer.concat(chunks);
          const ct = String(res.headers['content-type'] || '');
          const isText =
            ct.includes('text/') ||
            ct.includes('json') ||
            ct.includes('javascript') ||
            ct.includes('xml') ||
            ct.includes('svg');

          resolve({
            ok: true,
            status: res.statusCode || 200,
            headers: res.headers,
            body: isText ? bodyBuf.toString('utf8') : bodyBuf.toString('base64'),
            isBase64: !isText
          });
        });
      });

      req.on('error', (err) => {
        resolve({ ok: false, error: err.message || 'Local server unreachable' });
      });

      if (payload.body && !['GET', 'HEAD'].includes(opts.method)) {
        const bodyStr = typeof payload.body === 'string' ? payload.body : JSON.stringify(payload.body);
        req.write(bodyStr);
      }
      req.end();
    } catch (err) {
      resolve({ ok: false, error: err.message || 'Invalid local request' });
    }
  });
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
