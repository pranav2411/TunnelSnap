const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const http = require('http');

const APP_URL = process.env.TUNNELSNAP_APP_URL || 'https://tunnel-snap.vercel.app';

let mainWin = null;

function createWindow() {
  mainWin = new BrowserWindow({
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

  mainWin.loadURL(APP_URL);

  // Open external links in default browser
  mainWin.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://accounts.google.com') || url.startsWith(APP_URL)) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

// System-Browser Google OAuth Bridge (uses user's real Chrome/Safari logged-in Google accounts)
ipcMain.handle('tunnelsnap-open-browser-auth', async (_event, mode) => {
  return new Promise((resolve) => {
    let settled = false;
    const cbServer = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        return res.end();
      }
      if (req.method === 'POST' && req.url === '/auth-done') {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          try {
            const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
            if (!settled) {
              settled = true;
              cbServer.close();
              if (mainWin) {
                if (mainWin.isMinimized()) mainWin.restore();
                mainWin.focus();
              }
              resolve({ ok: true, data });
            }
          } catch (err) {
            res.writeHead(400);
            res.end(JSON.stringify({ ok: false }));
          }
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    cbServer.listen(0, '127.0.0.1', () => {
      const { port } = cbServer.address();
      const authUrl = `${APP_URL}/?desktop_auth=1&mode=${encodeURIComponent(mode || 'login')}&cb_port=${port}`;
      shell.openExternal(authUrl);
    });

    setTimeout(() => {
      if (!settled) {
        settled = true;
        try { cbServer.close(); } catch (e) {}
        resolve({ ok: false, error: 'Browser sign-in timed out.' });
      }
    }, 180000);
  });
});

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
