const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const http = require('http');
const net = require('net');
const { exec } = require('child_process');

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

// Scan active listening localhost ports on Mac/Windows/Linux
function probeHttpTitle(port) {
  return new Promise((resolve) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: '/', timeout: 450 }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        if (raw.length < 4096) raw += chunk;
      });
      res.on('end', () => {
        const m = raw.match(/<title[^>]*>([^<]+)<\/title>/i);
        resolve({
          isHttp: true,
          status: res.statusCode || 200,
          title: m ? m[1].trim().slice(0, 48) : `HTTP ${res.statusCode || 200} Server`
        });
      });
    });
    req.on('error', () => resolve({ isHttp: false, status: null, title: 'TCP Service' }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ isHttp: false, status: null, title: 'TCP Service' });
    });
  });
}

function checkTcpPort(port) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host: '127.0.0.1', port });
    const timer = setTimeout(() => {
      sock.destroy();
      resolve(false);
    }, 250);
    sock.on('connect', () => {
      clearTimeout(timer);
      sock.destroy();
      resolve(true);
    });
    sock.on('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

ipcMain.handle('tunnelsnap-scan-ports', async () => {
  const portMap = new Map();

  // 1. OS-level listening ports (lsof on Mac/Linux, netstat on Windows)
  await new Promise((resolve) => {
    const cmd = process.platform === 'win32'
      ? 'netstat -ano -p TCP'
      : 'lsof -iTCP -sTCP:LISTEN -P -n';
    exec(cmd, { timeout: 2500 }, (err, stdout) => {
      if (!err && stdout) {
        stdout.split(/\r?\n/).forEach((line) => {
          if (process.platform === 'win32') {
            if (!/LISTENING/i.test(line)) return;
            const m = line.match(/(?:127\.0\.0\.1|0\.0\.0\.0|\[::\]):(\d+)/);
            if (m) {
              const p = parseInt(m[1], 10);
              if (p >= 80 && p <= 65000) portMap.set(p, { port: p, process: 'Local Server' });
            }
          } else {
            const proc = line.trim().split(/\s+/)[0] || 'Local Server';
            const m = line.match(/(?:127\.0\.0\.1|localhost|\*|\[::1?\]):(\d+)\s+\(LISTEN\)/);
            if (m) {
              const p = parseInt(m[1], 10);
              if (p >= 80 && p <= 65000 && !['ControlCe', 'rapportd', 'AirPlayXP'].includes(proc)) {
                portMap.set(p, { port: p, process: proc });
              }
            }
          }
        });
      }
      resolve();
    });
  });

  // 2. Also probe common dev ports directly
  const commonPorts = [3000, 3001, 4000, 4200, 5000, 5173, 5174, 8000, 8080, 8888, 9000];
  await Promise.all(commonPorts.map(async (p) => {
    if (!portMap.has(p) && await checkTcpPort(p)) {
      portMap.set(p, { port: p, process: 'Dev Server' });
    }
  }));

  // 3. Enrich with HTTP <title>
  const results = await Promise.all(
    Array.from(portMap.values())
      .sort((a, b) => a.port - b.port)
      .slice(0, 12)
      .map(async (item) => {
        const info = await probeHttpTitle(item.port);
        return {
          port: item.port,
          process: item.process,
          isHttp: info.isHttp,
          status: info.status,
          title: info.title
        };
      })
  );

  return { ok: true, servers: results };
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
