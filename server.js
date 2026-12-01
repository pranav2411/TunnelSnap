require('dotenv').config();
const express = require('express');
const http = require('http');
const os = require('os');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');
const QRCode = require('qrcode');
const Razorpay = require('razorpay');
const localtunnel = require('localtunnel');
const { WebSocketServer, WebSocket } = require('ws');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

// Active developer sessions: sessionId -> session object
const activeSessions = new Map();
// Pending HTTP requests awaiting relay response: requestId -> { req, res, timeout }
const pendingRelayRequests = new Map();

const PORT = process.env.PORT || 4050;

// Initialize Razorpay Gateway
const isRazorpayConfigured = Boolean(
  process.env.RAZORPAY_KEY_ID &&
  process.env.RAZORPAY_KEY_SECRET &&
  !process.env.RAZORPAY_KEY_ID.includes('YourKeyIdHere') &&
  !process.env.RAZORPAY_KEY_SECRET.includes('YourKeySecretHere')
);

let razorpayInstance = null;
if (isRazorpayConfigured) {
  try {
    razorpayInstance = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET
    });
    console.log('[Razorpay] Gateway initialized with Key ID:', process.env.RAZORPAY_KEY_ID);
  } catch (err) {
    console.error('[Razorpay] Initialization error:', err.message);
  }
} else {
  console.log('[Razorpay] Running in Sandbox / Test Mode. Add real keys to .env to enable live checkout.');
}

app.set('trust proxy', 1);

// CORS Middleware for Split Vercel Frontend + Persistent Node Backend
const defaultOrigins = [
  'https://tunnel-snap.vercel.app',
  'https://tunnelsnap.pixorva.com',
  'http://localhost:4050',
  'http://127.0.0.1:4050'
];
const envOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
const allowedOrigins = new Set([...defaultOrigins, ...envOrigins]);

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && (allowedOrigins.has(origin) || origin.endsWith('.vercel.app'))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public'), {
  etag: false,
  maxAge: 0,
  setHeaders: (res, path) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
}));

// Legal & Policy Direct URLs (Redirect to client modal hash)
app.get('/terms', (req, res) => res.redirect('/#terms'));
app.get('/privacy', (req, res) => res.redirect('/#privacy'));
app.get('/refund', (req, res) => res.redirect('/#refund'));
app.get('/contact', (req, res) => res.redirect('/#contact'));

// WebSocket Upgrade Handler for In-Browser Relay
server.on('upgrade', (request, socket, head) => {
  const host = request.headers.host || 'localhost';
  const parsedUrl = new URL(request.url, `http://${host}`);

  if (parsedUrl.pathname === '/api/relay-ws') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

// WebSocket Connection from Developer's Browser Tab
wss.on('connection', (ws, req) => {
  const host = req.headers.host || 'localhost';
  const parsedUrl = new URL(req.url, `http://${host}`);
  const sessionId = parsedUrl.searchParams.get('sessionId') || 'default';
  const targetPort = parseInt(parsedUrl.searchParams.get('targetPort'), 10) || 3000;

  console.log(`[Relay WS] Developer browser connected for session [${sessionId}] targeting localhost:${targetPort}`);

  let session = activeSessions.get(sessionId);
  if (!session) {
    session = {
      id: sessionId,
      active: true,
      targetPort: targetPort,
      ws: ws,
      terminalCommand: `bore local ${targetPort} --to bore.pub`,
      terminalCommandAlt: `npx -y localtunnel --port ${targetPort}`
    };
    activeSessions.set(sessionId, session);
  } else {
    session.ws = ws;
    session.targetPort = targetPort;
  }

  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message.toString());
      if (data.type === 'HTTP_RESPONSE') {
        const pending = pendingRelayRequests.get(data.requestId);
        if (pending) {
          clearTimeout(pending.timeout);
          pendingRelayRequests.delete(data.requestId);

          pending.res.status(data.status || 200);

          if (data.headers) {
            Object.entries(data.headers).forEach(([k, v]) => {
              const lower = k.toLowerCase();
              if (!['content-encoding', 'transfer-encoding', 'connection', 'content-length'].includes(lower)) {
                try { pending.res.setHeader(k, v); } catch (e) { }
              }
            });
          }

          let responseBody = data.body || '';

          // If HTML response, inject <base href="/live/sessionId/"> so relative scripts/styles load properly
          const contentType = pending.res.getHeader('content-type') || '';
          if (typeof responseBody === 'string' && contentType.includes('text/html')) {
            const baseTag = `<base href="/live/${sessionId}/">`;
            if (responseBody.includes('<head>')) {
              responseBody = responseBody.replace('<head>', `<head>${baseTag}`);
            } else if (responseBody.includes('<html>')) {
              responseBody = responseBody.replace('<html>', `<html><head>${baseTag}</head>`);
            } else {
              responseBody = `${baseTag}${responseBody}`;
            }
          }

          if (data.isBase64 && responseBody) {
            pending.res.send(Buffer.from(responseBody, 'base64'));
          } else {
            pending.res.send(responseBody);
          }
        }
      }
    } catch (e) {
      console.error('[Relay WS] Error processing message from developer:', e);
    }
  });

  ws.on('close', () => {
    console.log(`[Relay WS] Developer browser tab disconnected for session [${sessionId}]`);
    if (session && session.ws === ws) {
      session.ws = null;
    }
  });
});

// Shared helper to relay an incoming HTTP request to a connected session WebSocket
function relayHttpRequestToSession(session, subUrl, req, res) {
  const requestId = crypto.randomUUID();
  const timeout = setTimeout(() => {
    pendingRelayRequests.delete(requestId);
    if (!res.headersSent) {
      res.status(504).send(`
        <!DOCTYPE html>
        <html>
        <head><title>Gateway Timeout - TunnelSnap</title><meta name="viewport" content="width=device-width, initial-scale=1"></head>
        <body style="font-family: system-ui, sans-serif; padding: 40px; text-align: center; background: #0f172a; color: #fff;">
          <h2 style="color: #f59e0b;">504 Gateway Timeout</h2>
          <p style="color: #94a3b8;">The developer relay is connected, but did not receive a response from <strong>localhost:${session.targetPort}</strong> in time.</p>
          <p style="color: #cbd5e1;">Make sure your local dev server is running on port ${session.targetPort}.</p>
        </body>
        </html>
      `);
    }
  }, 15000);

  pendingRelayRequests.set(requestId, { req, res, timeout });

  addAccessLog({
    clientIp: req.ip || 'Remote Tester',
    device: req.headers['user-agent']?.includes('Mobile') ? 'Mobile Phone' : 'Remote Tester',
    deviceType: 'remote',
    target: session.url,
    action: `${req.method} ${subUrl}`
  });

  session.ws.send(JSON.stringify({
    type: 'HTTP_REQUEST',
    requestId,
    method: req.method,
    url: subUrl,
    headers: req.headers,
    body: req.body
  }));
}

// Public Live Tunnel Gateway: Access localhost through developer's browser or CLI relay
app.all('/live/:sessionId*', (req, res) => {
  const sessionId = req.params.sessionId;
  const session = activeSessions.get(sessionId);

  if (!session || !session.active) {
    return res.status(404).send(`
      <!DOCTYPE html>
      <html>
      <head><title>Session Ended - TunnelSnap</title><meta name="viewport" content="width=device-width, initial-scale=1"></head>
      <body style="font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; text-align: center; padding: 20px;">
        <div style="background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); border-radius: 16px; padding: 40px; max-width: 480px; box-shadow: 0 20px 40px rgba(0,0,0,0.5);">
          <h2 style="color: #e11d48; margin-top: 0;">Session Completed or Inactive</h2>
          <p style="color: #94a3b8; font-size: 0.95rem; line-height: 1.6;">This developer preview session has timed out or was closed.</p>
          <a href="/" style="display: inline-block; margin-top: 16px; background: #e11d48; color: #fff; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: 600;">Launch New Tunnel &rarr;</a>
        </div>
      </body>
      </html>
    `);
  }

  // Bind session cookie so root-relative assets (e.g. Next.js /_next/static/*) route seamlessly
  res.setHeader('Set-Cookie', `tunnelsnap_sid=${encodeURIComponent(sessionId)}; Path=/; SameSite=Lax`);

  // If Relay (Browser or TunnelSnap CLI) is actively connected via WebSocket
  if (session.ws && session.ws.readyState === WebSocket.OPEN) {
    const prefix = `/live/${sessionId}`;
    let subUrl = req.originalUrl;
    if (subUrl.startsWith(prefix)) {
      subUrl = subUrl.substring(prefix.length) || '/';
    }
    relayHttpRequestToSession(session, subUrl, req, res);
  } else {
    // Waiting for Developer Connection
    res.status(503).send(`
      <!DOCTYPE html>
      <html>
      <head><title>Connecting to Developer - TunnelSnap</title><meta name="viewport" content="width=device-width, initial-scale=1"></head>
      <body style="font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; text-align: center; padding: 20px;">
        <div style="background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); border-radius: 16px; padding: 40px; max-width: 520px; box-shadow: 0 20px 40px rgba(0,0,0,0.5);">
          <div style="display: inline-block; width: 14px; height: 14px; border-radius: 50%; background: #f59e0b; margin-bottom: 12px; box-shadow: 0 0 12px #f59e0b;"></div>
          <h2 style="color: #f8fafc; margin-top: 0;">Waiting for Developer to Connect</h2>
          <p style="color: #94a3b8; font-size: 0.95rem; line-height: 1.6;">
            Run this 1-line bridge in your terminal (works with Next.js, Vite, Flask &amp; any local app):
          </p>
          <pre style="background:#020617; color:#38bdf8; padding:12px; border-radius:8px; overflow-x:auto; font-size:0.8rem;">${session.terminalCommand}</pre>
          <script>setTimeout(() => location.reload(), 3000);</script>
        </div>
      </body>
      </html>
    `);
  }
});

// Zero-Dependency Node.js CLI Bridge (Works on any Mac/Windows/Linux desktop with Node 16+)
app.get('/cli/:sessionId', (req, res) => {
  const sessionId = req.params.sessionId.replace(/[^a-zA-Z0-9_-]/g, '');
  const port = parseInt(req.query.port, 10) || 3000;
  const protocol = req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http');
  const host = req.headers.host || 'tunnelsnap-backend.onrender.com';
  const isTls = protocol === 'https';

  const cliScript = `#!/usr/bin/env node
const http = require('http');
const https = require('https');
const crypto = require('crypto');

const SESSION_ID = ${JSON.stringify(sessionId)};
const TARGET_PORT = ${port};
const HOST_HEADER = ${JSON.stringify(host)};
const [HOST_NAME, HOST_PORT] = HOST_HEADER.split(':');
const USE_TLS = ${isTls};
const WS_PATH = '/api/relay-ws?sessionId=' + encodeURIComponent(SESSION_ID) + '&targetPort=' + TARGET_PORT;

function buildFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  const mask = crypto.randomBytes(4);
  let header;
  if (len < 126) {
    header = Buffer.alloc(6);
    header[0] = 0x81;
    header[1] = 0x80 | len;
    mask.copy(header, 2);
  } else if (len < 65536) {
    header = Buffer.alloc(8);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
    mask.copy(header, 4);
  } else {
    header = Buffer.alloc(14);
    header[0] = 0x81;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
    mask.copy(header, 10);
  }
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i % 4];
  return Buffer.concat([header, masked]);
}

function connect() {
  const key = crypto.randomBytes(16).toString('base64');
  const mod = USE_TLS ? https : http;
  const req = mod.request({
    hostname: HOST_NAME,
    port: HOST_PORT ? parseInt(HOST_PORT, 10) : (USE_TLS ? 443 : 80),
    path: WS_PATH,
    headers: {
      'Connection': 'Upgrade',
      'Upgrade': 'websocket',
      'Sec-WebSocket-Key': key,
      'Sec-WebSocket-Version': '13',
      'Host': HOST_HEADER
    }
  });

  req.on('upgrade', (res, socket) => {
    console.log('\\n[TunnelSnap] Connected! Tunneling http://localhost:' + TARGET_PORT + ' -> ' + (USE_TLS ? 'https://' : 'http://') + HOST_HEADER + '/live/' + SESSION_ID);
    console.log('[TunnelSnap] Press Ctrl+C to stop.\\n');

    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f;
        let len = buf[1] & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          offset = 10;
        }
        if (buf.length < offset + len) return;
        const payload = buf.subarray(offset, offset + len);
        buf = buf.subarray(offset + len);

        if (opcode === 0x08) { socket.end(); return; }
        if (opcode === 0x09) {
          const pong = Buffer.from([0x8a, 0x80, 0, 0, 0, 0]);
          socket.write(pong);
          continue;
        }
        if (opcode === 0x01) {
          try {
            const msg = JSON.parse(payload.toString('utf8'));
            if (msg.type === 'HTTP_REQUEST') {
              handleLocalRequest(msg, (resp) => {
                socket.write(buildFrame(JSON.stringify(resp)));
              });
            }
          } catch (e) {}
        }
      }
    });

    socket.on('close', () => {
      console.log('[TunnelSnap] Connection closed. Reconnecting in 2s...');
      setTimeout(connect, 2000);
    });
    socket.on('error', () => {});
  });

  req.on('error', (err) => {
    console.error('[TunnelSnap] Relay error:', err.message, '- retrying in 3s...');
    setTimeout(connect, 3000);
  });
  req.end();
}

function handleLocalRequest(msg, sendResp) {
  const opts = {
    hostname: '127.0.0.1',
    port: TARGET_PORT,
    path: msg.url || '/',
    method: msg.method || 'GET',
    headers: { ...(msg.headers || {}), host: 'localhost:' + TARGET_PORT }
  };
  delete opts.headers['accept-encoding'];
  delete opts.headers['content-length'];

  const localReq = http.request(opts, (localRes) => {
    const chunks = [];
    localRes.on('data', (c) => chunks.push(c));
    localRes.on('end', () => {
      const bodyBuf = Buffer.concat(chunks);
      const ct = String(localRes.headers['content-type'] || '');
      const isText = ct.includes('text/') || ct.includes('json') || ct.includes('javascript') || ct.includes('xml') || ct.includes('svg');
      sendResp({
        type: 'HTTP_RESPONSE',
        requestId: msg.requestId,
        status: localRes.statusCode || 200,
        headers: localRes.headers,
        body: isText ? bodyBuf.toString('utf8') : bodyBuf.toString('base64'),
        isBase64: !isText
      });
    });
  });

  localReq.on('error', () => {
    sendResp({
      type: 'HTTP_RESPONSE',
      requestId: msg.requestId,
      status: 502,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      body: '<h2>502 Bad Gateway</h2><p>Could not connect to localhost:' + TARGET_PORT + '. Make sure your local dev server is running.</p>',
      isBase64: false
    });
  });

  if (msg.body && !['GET', 'HEAD'].includes(opts.method)) {
    const bodyStr = typeof msg.body === 'string' ? msg.body : JSON.stringify(msg.body);
    localReq.write(bodyStr);
  }
  localReq.end();
}

connect();
`;
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.send(cliScript);
});

// In-memory access logs
const accessLogs = [];
const MAX_LOGS = 60;

function addAccessLog(logEntry) {
  accessLogs.unshift({
    id: Date.now() + Math.random().toString(36).substring(2, 7),
    timestamp: new Date().toISOString(),
    ...logEntry
  });
  if (accessLogs.length > MAX_LOGS) {
    accessLogs.pop();
  }
}

// Global Time-Limited Tunnel Session State
let activeSession = {
  active: false,
  url: null,
  provider: 'TunnelSnap Direct',
  targetPort: 3000,
  durationMinutes: 5,
  startedAt: null,
  expiresAt: null,
  timerId: null,
  process: null
};

// Terminate active tunnel session
function stopActiveSession(reason = 'expired') {
  if (!activeSession.active) return;

  if (activeSession.timerId) {
    clearTimeout(activeSession.timerId);
    activeSession.timerId = null;
  }

  if (activeSession.process) {
    try {
      activeSession.process.kill('SIGTERM');
      setTimeout(() => {
        if (activeSession.process) {
          try { activeSession.process.kill('SIGKILL'); } catch (e) { }
        }
      }, 1000);
    } catch (e) {
      console.error('Error killing tunnel process', e);
    }
    activeSession.process = null;
  }

  const prevUrl = activeSession.url;
  activeSession.active = false;
  activeSession.url = null;

  addAccessLog({
    clientIp: 'Host Machine',
    device: 'TunnelSnap Controller',
    deviceType: 'system',
    target: prevUrl || 'Tunnel',
    action: reason === 'expired' ? 'Session Expired (Access Closed)' : 'Access Revoked by Developer'
  });

  console.log(`[TunnelSnap] Session ended (${reason}). Access revoked.`);
}

// Start Global Tunnel with Automatic Fallback (Bore primary, Localtunnel secondary)
function tryBoreTunnel(targetPort) {
  return new Promise((resolve, reject) => {
    let resolved = false;
    let proc;

    try {
      proc = spawn('bore', ['local', `${targetPort}`, '--to', 'bore.pub']);
    } catch (err) {
      return reject(err);
    }

    const timer = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        try { proc.kill(); } catch (e) { }
        reject(new Error('Timed out waiting for bore edge server'));
      }
    }, 8000);

    const onData = (data) => {
      const output = data.toString();
      const match = output.match(/listening at bore\.pub:(\d+)/);
      if (match && !resolved) {
        resolved = true;
        clearTimeout(timer);
        const remotePort = match[1];
        resolve({
          url: `http://bore.pub:${remotePort}`,
          provider: 'TunnelSnap Global Edge (Bore)',
          process: proc
        });
      }
    };

    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);

    proc.on('error', (err) => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timer);
        reject(err);
      }
    });

    proc.on('close', (code) => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timer);
        reject(new Error(`Bore process exited with code ${code}`));
      } else {
        if (activeSession.active) {
          stopActiveSession('process_closed');
        }
      }
    });
  });
}

function tryLocalTunnel(targetPort) {
  return new Promise((resolve, reject) => {
    let resolved = false;
    const timer = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        reject(new Error('Timed out establishing fallback tunnel connection'));
      }
    }, 15000);

    localtunnel({ port: targetPort }, (err, tunnel) => {
      if (err) {
        if (!resolved) {
          resolved = true;
          clearTimeout(timer);
          return reject(err);
        }
      }
      if (!resolved) {
        resolved = true;
        clearTimeout(timer);
        resolve({
          url: tunnel.url,
          provider: 'TunnelSnap Global Edge (Direct)',
          process: {
            kill: () => {
              try { tunnel.close(); } catch (e) { }
            }
          }
        });
      }
    });
  });
}

async function startTunnel(targetPort) {
  try {
    return await tryBoreTunnel(targetPort);
  } catch (boreErr) {
    console.warn('[TunnelSnap] Bore unavailable or failed (' + boreErr.message + '), engaging fallback tunnel...');
    try {
      return await tryLocalTunnel(targetPort);
    } catch (fallbackErr) {
      throw new Error(`Unable to establish tunnel: ${boreErr.message}. Fallback: ${fallbackErr.message}`);
    }
  }
}


// Health Check Endpoint for PaaS / Load Balancers (Render, Railway, Fly.io)
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'tunnelsnap-relay',
    uptimeSeconds: Math.floor(process.uptime()),
    activeSessions: activeSessions.size,
    razorpayConfigured: isRazorpayConfigured,
    googleAuthConfigured: Boolean(process.env.GOOGLE_CLIENT_ID)
  });
});

// ============================================================================
// Authentication & User Store (Email/Password + Google OAuth)
// ============================================================================
const DATA_DIR = path.join(__dirname, '.data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const AUTH_SECRET = process.env.AUTH_SECRET || crypto.randomBytes(32).toString('hex');
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';

function loadUsersMap() {
  try {
    if (fs.existsSync(USERS_FILE)) {
      return JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
    }
  } catch (err) {
    console.error('[Auth] Failed to read users store:', err.message);
  }
  return {};
}

function saveUsersMap(map) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(USERS_FILE, JSON.stringify(map, null, 2));
  } catch (err) {
    console.error('[Auth] Failed to persist users store:', err.message);
  }
}

const usersStore = loadUsersMap();

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, key] = storedHash.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function createAuthToken(email) {
  const payload = Buffer.from(JSON.stringify({ email, iat: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function sanitizeUser(u) {
  return {
    name: u.name,
    email: u.email,
    phone: u.phone || '',
    role: u.role || 'Developer',
    provider: u.provider || 'email',
    profileComplete: u.profileComplete !== undefined ? u.profileComplete : Boolean(u.phone),
    freePasses: u.freePasses ?? 10,
    registeredAt: u.registeredAt,
    loggedIn: true
  };
}

app.get('/api/auth/config', (req, res) => {
  res.json({
    googleClientId: GOOGLE_CLIENT_ID
  });
});

app.post('/api/auth/signup', (req, res) => {
  const { name, email, phone, role, password } = req.body || {};
  const normalizedEmail = String(email || '').trim().toLowerCase();

  if (!name || String(name).trim().length < 2) {
    return res.status(400).json({ success: false, error: 'Please enter your full name (at least 2 characters).' });
  }
  if (!normalizedEmail || !normalizedEmail.includes('@') || !normalizedEmail.includes('.')) {
    return res.status(400).json({ success: false, error: 'Please enter a valid email address.' });
  }
  const cleanPhone = String(phone || '').replace(/\D/g, '');
  if (!cleanPhone || cleanPhone.length < 10) {
    return res.status(400).json({ success: false, error: 'Please enter a valid 10-digit mobile number.' });
  }
  if (!password || String(password).length < 6) {
    return res.status(400).json({ success: false, error: 'Password must be at least 6 characters.' });
  }
  if (usersStore[normalizedEmail]) {
    return res.status(409).json({
      success: false,
      code: 'ACCOUNT_EXISTS',
      error: 'An account with this email already exists. Please log in instead.'
    });
  }

  const newUser = {
    name: String(name).trim(),
    email: normalizedEmail,
    phone: '+91 ' + cleanPhone.slice(-10),
    role: role || 'Developer',
    provider: 'email',
    passwordHash: hashPassword(String(password)),
    freePasses: 10,
    registeredAt: new Date().toISOString()
  };

  usersStore[normalizedEmail] = newUser;
  saveUsersMap(usersStore);

  return res.json({
    success: true,
    isNewUser: true,
    user: sanitizeUser(newUser),
    token: createAuthToken(normalizedEmail)
  });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  const normalizedEmail = String(email || '').trim().toLowerCase();

  if (!normalizedEmail || !normalizedEmail.includes('@')) {
    return res.status(400).json({ success: false, error: 'Please enter a valid email address.' });
  }
  if (!password) {
    return res.status(400).json({ success: false, error: 'Please enter your password.' });
  }

  const existing = usersStore[normalizedEmail];
  if (!existing) {
    return res.status(401).json({
      success: false,
      code: 'USER_NOT_FOUND',
      error: 'No account found with this email. Please create an account first.'
    });
  }
  if (existing.provider === 'google' && !existing.passwordHash) {
    return res.status(401).json({
      success: false,
      code: 'USE_GOOGLE',
      error: 'This account uses Google Sign-In. Please click "Continue with Google".'
    });
  }
  if (!verifyPassword(String(password), existing.passwordHash)) {
    return res.status(401).json({
      success: false,
      code: 'INVALID_PASSWORD',
      error: 'Incorrect password. Please try again.'
    });
  }

  return res.json({
    success: true,
    isNewUser: false,
    user: sanitizeUser(existing),
    token: createAuthToken(normalizedEmail)
  });
});

app.post('/api/auth/google', async (req, res) => {
  try {
    const { idToken, accessToken, mode } = req.body || {};
    const authFlow = mode === 'signup' ? 'signup' : 'login';

    if (!GOOGLE_CLIENT_ID) {
      return res.status(503).json({
        success: false,
        error: 'Google Sign-In is not configured on the server yet. Add GOOGLE_CLIENT_ID to Render environment variables.'
      });
    }

    let verifiedEmail = '';
    let verifiedName = '';

    if (accessToken) {
      const userInfoResp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (!userInfoResp.ok) {
        return res.status(401).json({ success: false, error: 'Google account verification failed.' });
      }
      const payload = await userInfoResp.json();
      verifiedEmail = String(payload.email || '').trim().toLowerCase();
      verifiedName = String(payload.name || (verifiedEmail ? verifiedEmail.split('@')[0] : '')).trim();
    } else if (idToken) {
      const tokenResp = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
      if (!tokenResp.ok) {
        return res.status(401).json({ success: false, error: 'Google token verification failed.' });
      }
      const payload = await tokenResp.json();
      if (payload.aud !== GOOGLE_CLIENT_ID) {
        return res.status(401).json({ success: false, error: 'Google token audience mismatch.' });
      }
      verifiedEmail = String(payload.email || '').trim().toLowerCase();
      verifiedName = String(payload.name || (verifiedEmail ? verifiedEmail.split('@')[0] : '')).trim();
    } else {
      return res.status(400).json({ success: false, error: 'Missing Google authentication token.' });
    }

    if (!verifiedEmail || !verifiedEmail.includes('@')) {
      return res.status(400).json({ success: false, error: 'Please provide a valid Google email address.' });
    }

    const existing = usersStore[verifiedEmail];

    if (authFlow === 'signup') {
      if (existing) {
        return res.status(409).json({
          success: false,
          code: 'GOOGLE_ACCOUNT_EXISTS',
          error: 'This Google account is already registered. Please switch to Log In and click "Continue with Google".'
        });
      }
      const newUser = {
        name: verifiedName || verifiedEmail.split('@')[0],
        email: verifiedEmail,
        phone: '',
        role: 'Frontend Developer',
        provider: 'google',
        profileComplete: false,
        freePasses: 10,
        registeredAt: new Date().toISOString()
      };
      usersStore[verifiedEmail] = newUser;
      saveUsersMap(usersStore);

      return res.json({
        success: true,
        isNewUser: true,
        needsProfileSetup: true,
        user: sanitizeUser(newUser),
        token: createAuthToken(verifiedEmail)
      });
    }

    // authFlow === 'login' (Returning Google user)
    if (!existing) {
      return res.status(404).json({
        success: false,
        code: 'GOOGLE_ACCOUNT_NOT_FOUND',
        error: 'No TunnelSnap account found for this Google email. Please sign up with Google first to claim your 10 free passes.'
      });
    }

    return res.json({
      success: true,
      isNewUser: false,
      needsProfileSetup: existing.profileComplete === false,
      user: sanitizeUser(existing),
      token: createAuthToken(verifiedEmail)
    });
  } catch (err) {
    console.error('[Auth Google] Error:', err);
    return res.status(500).json({ success: false, error: 'Google authentication failed.' });
  }
});

// Update User Profile (Used after Google Sign-Up & from Navbar Profile Settings)
app.post('/api/auth/profile', (req, res) => {
  const { email, name, phone, role } = req.body || {};
  const normalizedEmail = String(email || '').trim().toLowerCase();

  if (!normalizedEmail || !usersStore[normalizedEmail]) {
    return res.status(404).json({ success: false, error: 'User account not found.' });
  }
  if (!name || String(name).trim().length < 2) {
    return res.status(400).json({ success: false, error: 'Please enter your full name (at least 2 characters).' });
  }
  const cleanPhone = String(phone || '').replace(/\D/g, '');
  if (!cleanPhone || cleanPhone.length < 10) {
    return res.status(400).json({ success: false, error: 'Please enter a valid 10-digit mobile number.' });
  }

  const user = usersStore[normalizedEmail];
  user.name = String(name).trim();
  user.phone = '+91 ' + cleanPhone.slice(-10);
  user.role = role || user.role || 'Frontend Developer';
  user.profileComplete = true;
  saveUsersMap(usersStore);

  return res.json({
    success: true,
    user: sanitizeUser(user)
  });
});

// Reset Password (Verifies email + registered 10-digit mobile number)
app.post('/api/auth/reset-password', (req, res) => {
  const { email, phone, newPassword } = req.body || {};
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-10);

  if (!normalizedEmail || !usersStore[normalizedEmail]) {
    return res.status(404).json({ success: false, error: 'No account found with this email address.' });
  }
  if (!cleanPhone || cleanPhone.length < 10) {
    return res.status(400).json({ success: false, error: 'Please enter your registered 10-digit mobile number.' });
  }
  if (!newPassword || String(newPassword).length < 6) {
    return res.status(400).json({ success: false, error: 'New password must be at least 6 characters.' });
  }

  const user = usersStore[normalizedEmail];
  const storedDigits = String(user.phone || '').replace(/\D/g, '').slice(-10);
  if (storedDigits && storedDigits !== cleanPhone) {
    return res.status(401).json({ success: false, error: 'Mobile number does not match this account.' });
  }

  user.passwordHash = hashPassword(String(newPassword));
  if (!user.phone) user.phone = '+91 ' + cleanPhone;
  saveUsersMap(usersStore);

  return res.json({
    success: true,
    message: 'Password updated! You can now log in with your new password.'
  });
});

// REST API: Network info (for local offline fallback)
app.get('/api/network-info', (req, res) => {
  const nets = os.networkInterfaces();
  let primaryIp = '127.0.0.1';

  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        primaryIp = net.address;
        break;
      }
    }
  }

  res.json({
    hostname: os.hostname(),
    primaryIp,
    appPort: PORT
  });
});

// REST API: QR Code Generator
app.get('/api/qr', async (req, res) => {
  try {
    const text = req.query.text;
    if (!text) return res.status(400).json({ error: 'Missing text parameter' });

    const type = req.query.type || 'svg';
    const dark = req.query.dark || '#0f172a';
    const light = req.query.light || '#ffffff';

    if (type === 'svg') {
      const svg = await QRCode.toString(text, {
        type: 'svg',
        margin: 2,
        color: { dark, light }
      });
      res.type('image/svg+xml').send(svg);
    } else {
      const dataUrl = await QRCode.toDataURL(text, {
        margin: 2,
        width: 400,
        color: { dark, light }
      });
      res.json({ dataUrl });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// REST API: Check health of target port
app.get('/api/check-health', (req, res) => {
  const port = parseInt(req.query.port, 10) || 3000;
  const clientReq = http.request({
    host: '127.0.0.1',
    port: port,
    path: '/',
    method: 'GET',
    timeout: 2000
  }, (clientRes) => {
    res.json({
      alive: true,
      statusCode: clientRes.statusCode,
      target: `http://localhost:${port}`
    });
    clientRes.resume();
  });

  clientReq.on('timeout', () => {
    clientReq.destroy();
    res.json({ alive: false, message: 'Timed out connecting to localhost' });
  });

  clientReq.on('error', () => {
    res.json({ alive: false, message: `No service responding on localhost:${port}` });
  });

  clientReq.end();
});

// REST API: Get current Tunnel Session Status
app.get('/api/tunnel/status', (req, res) => {
  const now = Date.now();
  const requestedId = req.query.sessionId ? String(req.query.sessionId) : '';
  const target = (requestedId && activeSessions.get(requestedId)) || activeSession;
  let remainingSeconds = 0;

  if (target && target.active && target.expiresAt) {
    remainingSeconds = Math.max(0, Math.round((target.expiresAt - now) / 1000));
    if (remainingSeconds <= 0) {
      stopActiveSession('expired');
      if (target.id) activeSessions.delete(target.id);
    }
  }

  res.json({
    active: Boolean(target && target.active && remainingSeconds > 0),
    sessionId: target ? target.id : null,
    url: target ? target.url : null,
    provider: target ? target.provider : null,
    targetPort: target ? target.targetPort : null,
    durationMinutes: target ? target.durationMinutes : null,
    startedAt: target ? target.startedAt : null,
    expiresAt: target ? target.expiresAt : null,
    remainingSeconds: remainingSeconds,
    terminalCommand: target ? target.terminalCommand : null
  });
});

// REST API: Start Global Time-Limited Tunnel Session (Dual Mode: Browser Relay + Terminal Command)
app.post('/api/tunnel/start', async (req, res) => {
  const targetPort = parseInt(req.body.targetPort, 10) || 3000;
  const durationMinutes = Math.min(180, Math.max(1, parseInt(req.body.durationMinutes, 10) || 5));
  const planName = req.body.planName || (durationMinutes === 5 ? '5-Min Free Pass' : `${durationMinutes}-Min Paid Pass`);

  const sessionId = `snap_${Math.random().toString(36).substring(2, 8)}`;
  const now = Date.now();
  const expiresAt = now + durationMinutes * 60 * 1000;

  const protocol = req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http');
  const host = req.headers.host || 'tunnelsnap-backend.onrender.com';
  const liveUrl = `${protocol}://${host}/live/${sessionId}`;
  const cliCommand = `curl -sSL ${protocol}://${host}/cli/${sessionId}?port=${targetPort} | node`;

  const sessionObj = {
    id: sessionId,
    active: true,
    url: liveUrl,
    provider: 'TunnelSnap Dual Relay',
    targetPort: targetPort,
    durationMinutes: durationMinutes,
    startedAt: now,
    expiresAt: expiresAt,
    ws: null,
    terminalCommand: cliCommand,
    terminalCommandAlt: `npx -y localtunnel --port ${targetPort}`,
    timerId: setTimeout(() => {
      stopActiveSession('expired');
      activeSessions.delete(sessionId);
    }, durationMinutes * 60 * 1000)
  };

  activeSessions.set(sessionId, sessionObj);
  activeSession = sessionObj;

  addAccessLog({
    clientIp: req.ip || 'Developer',
    device: `TunnelSnap (${planName})`,
    deviceType: 'global',
    target: liveUrl,
    action: `Allocated tunnel for ${durationMinutes} min`
  });

  res.json({
    success: true,
    sessionId: sessionId,
    url: liveUrl,
    provider: 'TunnelSnap Dual Relay',
    targetPort: targetPort,
    durationMinutes: durationMinutes,
    expiresAt: expiresAt,
    remainingSeconds: durationMinutes * 60,
    terminalCommand: cliCommand,
    terminalCommandAlt: `npx -y localtunnel --port ${targetPort}`
  });
});

// REST API: Extend Active Session (+ minutes)
app.post('/api/tunnel/extend', (req, res) => {
  const requestedId = req.body && req.body.sessionId ? String(req.body.sessionId) : '';
  const target = (requestedId && activeSessions.get(requestedId)) || activeSession;
  if (!target || !target.active) {
    return res.status(400).json({ error: 'No active tunnel session to extend' });
  }

  const addMinutes = parseInt(req.body.addMinutes, 10) || 5;
  const now = Date.now();
  const currentRemaining = Math.max(0, target.expiresAt - now);
  const newDuration = target.durationMinutes + addMinutes;

  if (newDuration > 180) {
    return res.status(400).json({ error: 'Maximum session limit is 3 hours (180 minutes)' });
  }

  const newExpiresAt = now + currentRemaining + addMinutes * 60 * 1000;

  clearTimeout(target.timerId);
  target.expiresAt = newExpiresAt;
  target.durationMinutes = newDuration;
  target.timerId = setTimeout(() => {
    target.active = false;
    if (target.ws) { try { target.ws.close(); } catch (e) {} }
    if (target.id) activeSessions.delete(target.id);
    if (activeSession === target) stopActiveSession('expired');
  }, newExpiresAt - now);

  const remainingSeconds = Math.round((newExpiresAt - now) / 1000);

  addAccessLog({
    clientIp: 'Host Machine',
    device: 'Time Extension',
    deviceType: 'system',
    target: target.url,
    action: `Added +${addMinutes} min (${Math.round(remainingSeconds / 60)} min remaining)`
  });

  res.json({
    success: true,
    expiresAt: newExpiresAt,
    remainingSeconds: remainingSeconds
  });
});

// REST API: Stop Tunnel Session Manually
app.post('/api/tunnel/stop', (req, res) => {
  const requestedId = req.body && req.body.sessionId ? String(req.body.sessionId) : '';
  const target = (requestedId && activeSessions.get(requestedId)) || activeSession;
  if (target && target.active) {
    target.active = false;
    clearTimeout(target.timerId);
    if (target.ws) { try { target.ws.close(); } catch (e) {} }
    if (target.id) activeSessions.delete(target.id);
    if (activeSession === target) stopActiveSession('manual_stop');
    res.json({ success: true, message: 'Session stopped and access revoked' });
  } else {
    res.json({ success: true, message: 'No active session' });
  }
});

// REST API: Access logs
app.get('/api/access-logs', (req, res) => {
  res.json({ logs: accessLogs });
});

// ==========================================================================
// Razorpay Payment Gateway Integration
// ==========================================================================

// Get payment gateway configuration & status
app.get('/api/payment/config', (req, res) => {
  res.json({
    keyId: process.env.RAZORPAY_KEY_ID || '',
    isConfigured: isRazorpayConfigured,
    currency: 'INR'
  });
});

// Create Razorpay Order
app.post('/api/payment/create-order', async (req, res) => {
  try {
    const amountInInr = parseFloat(req.body.amount) || 10;
    const planMinutes = parseInt(req.body.planMinutes, 10) || 15;
    const planName = req.body.planName || `${planMinutes}-Min Pass`;
    const amountInPaise = Math.round(amountInInr * 100);

    if (isRazorpayConfigured && razorpayInstance) {
      const order = await razorpayInstance.orders.create({
        amount: amountInPaise,
        currency: 'INR',
        receipt: `rcpt_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        notes: {
          planMinutes: String(planMinutes),
          planName: planName
        }
      });

      res.json({
        success: true,
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        keyId: process.env.RAZORPAY_KEY_ID,
        isConfigured: true
      });
    } else {
      // Sandbox / Test fallback mode
      const mockOrderId = `order_mock_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      res.json({
        success: true,
        orderId: mockOrderId,
        amount: amountInPaise,
        currency: 'INR',
        keyId: process.env.RAZORPAY_KEY_ID || 'rzp_test_placeholder',
        isConfigured: false,
        message: 'Sandbox mode active. Insert real RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET into .env for live gateway.'
      });
    }
  } catch (err) {
    console.error('[Razorpay] Order creation error:', err);
    res.status(500).json({ error: err.message || 'Failed to create Razorpay order' });
  }
});

// Verify Razorpay Payment & Execute Action (Start or Extend)
app.post('/api/payment/verify', async (req, res) => {
  try {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      planMinutes = 15,
      planName = 'Paid Pass',
      targetPort = 3000,
      actionType = 'start' // 'start' | 'extend'
    } = req.body;

    // Verify HMAC signature if live credentials are configured
    if (isRazorpayConfigured && process.env.RAZORPAY_KEY_SECRET) {
      const expectedSignature = crypto
        .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest('hex');

      if (expectedSignature !== razorpay_signature) {
        return res.status(400).json({ success: false, error: 'Payment signature verification failed' });
      }
    }

    // Execute requested action upon payment verification
    if (actionType === 'extend') {
      if (!activeSession.active) {
        return res.status(400).json({ error: 'No active session to extend' });
      }
      const addMinutes = parseInt(planMinutes, 10) || 15;
      const now = Date.now();
      const currentRemaining = Math.max(0, activeSession.expiresAt - now);
      const newDuration = Math.min(180, activeSession.durationMinutes + addMinutes);
      const newExpiresAt = now + currentRemaining + addMinutes * 60 * 1000;

      clearTimeout(activeSession.timerId);
      activeSession.expiresAt = newExpiresAt;
      activeSession.durationMinutes = newDuration;
      activeSession.timerId = setTimeout(() => {
        stopActiveSession('expired');
      }, newExpiresAt - now);

      const remainingSeconds = Math.round((newExpiresAt - now) / 1000);

      addAccessLog({
        clientIp: 'Razorpay Gateway',
        device: `Paid Extension (${razorpay_payment_id || 'verified'})`,
        deviceType: 'payment',
        target: activeSession.url,
        action: `Paid extension +${addMinutes} min verified`
      });

      return res.json({
        success: true,
        actionType: 'extend',
        expiresAt: newExpiresAt,
        remainingSeconds: remainingSeconds,
        message: `Payment verified! Added +${addMinutes} minutes.`
      });
    } else {
      // Start a new tunnel session
      const duration = parseInt(planMinutes, 10) || 15;
      const port = parseInt(targetPort, 10) || 3000;

      const sessionId = `snap_${Math.random().toString(36).substring(2, 8)}`;
      const now = Date.now();
      const expiresAt = now + duration * 60 * 1000;

      const protocol = req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http');
      const host = req.headers.host || 'tunnelsnap-backend.onrender.com';
      const liveUrl = `${protocol}://${host}/live/${sessionId}`;
      const cliCommand = `curl -sSL ${protocol}://${host}/cli/${sessionId}?port=${port} | node`;

      const sessionObj = {
        id: sessionId,
        active: true,
        url: liveUrl,
        provider: 'TunnelSnap Dual Relay',
        targetPort: port,
        durationMinutes: duration,
        startedAt: now,
        expiresAt: expiresAt,
        ws: null,
        terminalCommand: cliCommand,
        terminalCommandAlt: `npx -y localtunnel --port ${port}`,
        timerId: setTimeout(() => {
          stopActiveSession('expired');
          activeSessions.delete(sessionId);
        }, duration * 60 * 1000)
      };

      activeSessions.set(sessionId, sessionObj);
      activeSession = sessionObj;

      addAccessLog({
        clientIp: 'Razorpay Gateway',
        device: `Paid Launch (${razorpay_payment_id || 'verified'})`,
        deviceType: 'payment',
        target: liveUrl,
        action: `Live tunnel activated for ${duration} min`
      });

      return res.json({
        success: true,
        actionType: 'start',
        sessionId: sessionId,
        url: liveUrl,
        provider: 'TunnelSnap Dual Relay',
        targetPort: port,
        durationMinutes: duration,
        expiresAt: expiresAt,
        remainingSeconds: duration * 60,
        terminalCommand: cliCommand,
        terminalCommandAlt: `npx -y localtunnel --port ${port}`,
        message: `Payment verified! ${duration}-minute tunnel launched.`
      });
    }
  } catch (err) {
    console.error('[Razorpay] Verification execution error:', err);
    res.status(500).json({ success: false, error: err.message || 'Payment processing failed' });
  }
});

// Cookie-based Root-Asset Passthrough (so Next.js /_next/*, Vite /@vite/*, etc. load inside /live/:sessionId)
app.use((req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/live/') || req.path.startsWith('/cli/')) {
    return next();
  }
  const cookieHeader = req.headers.cookie || '';
  const match = cookieHeader.match(/(?:^|;\s*)tunnelsnap_sid=([^;]+)/);
  if (match) {
    const sid = decodeURIComponent(match[1]);
    const session = activeSessions.get(sid);
    if (session && session.active && session.ws && session.ws.readyState === WebSocket.OPEN) {
      return relayHttpRequestToSession(session, req.originalUrl, req, res);
    }
  }
  next();
});

// 404 Fallback for unmatched routes
app.use((req, res) => {
  res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
});

// Start host server
server.listen(PORT, '0.0.0.0', () => {
  console.log('\n======================================================');
  console.log('TUNNELSNAP (formerly LocalBridge) IS RUNNING');
  console.log('======================================================');
  console.log(`Developer Dashboard:  http://localhost:${PORT}`);
  console.log('======================================================\n');
});
