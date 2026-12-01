#!/usr/bin/env node
'use strict';

const http = require('http');
const https = require('https');
const crypto = require('crypto');

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(`
TunnelSnap CLI — Share your localhost anywhere

Usage:
  npx tunnelsnap <port> [options]

Options:
  --minutes <n>   Session duration in minutes (1–180, default: 30)
  --host <url>    Relay backend URL (default: https://tunnelsnap-backend.onrender.com)
  -h, --help      Show help

Example:
  npx tunnelsnap 3000
  npx tunnelsnap 5173 --minutes 60
`);
  process.exit(0);
}

const portArg = args.find((a) => /^\d+$/.test(a));
const TARGET_PORT = parseInt(portArg, 10) || 3000;

const minIdx = args.indexOf('--minutes');
const DURATION_MINUTES = minIdx !== -1 && args[minIdx + 1] ? Math.min(180, Math.max(1, parseInt(args[minIdx + 1], 10) || 30)) : 30;

const hostIdx = args.indexOf('--host');
const BACKEND_URL = (hostIdx !== -1 && args[hostIdx + 1] ? args[hostIdx + 1] : 'https://tunnelsnap-backend.onrender.com').replace(/\/+$/, '');

function postJson(urlStr, payload) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const mod = u.protocol === 'https:' ? https : http;
    const body = JSON.stringify(payload);
    const req = mod.request({
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body)
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (err) {
          reject(new Error('Invalid JSON response from relay'));
        }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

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

function handleLocalRequest(msg, sendResp) {
  const opts = {
    hostname: '127.0.0.1',
    port: TARGET_PORT,
    path: msg.url || '/',
    method: msg.method || 'GET',
    headers: { ...(msg.headers || {}), host: `localhost:${TARGET_PORT}` }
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
      body: `<h2>502 Bad Gateway</h2><p>Could not connect to localhost:${TARGET_PORT}. Make sure your dev server is running.</p>`,
      isBase64: false
    });
  });

  if (msg.body && !['GET', 'HEAD'].includes(opts.method)) {
    const bodyStr = typeof msg.body === 'string' ? msg.body : JSON.stringify(msg.body);
    localReq.write(bodyStr);
  }
  localReq.end();
}

function connectWs(backendUrl, sessionId) {
  const u = new URL(backendUrl);
  const isTls = u.protocol === 'https:';
  const mod = isTls ? https : http;
  const wsPath = `/api/relay-ws?sessionId=${encodeURIComponent(sessionId)}&targetPort=${TARGET_PORT}`;

  const req = mod.request({
    hostname: u.hostname,
    port: u.port || (isTls ? 443 : 80),
    path: wsPath,
    headers: {
      'Connection': 'Upgrade',
      'Upgrade': 'websocket',
      'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'),
      'Sec-WebSocket-Version': '13',
      'Host': u.host
    }
  });

  req.on('upgrade', (res, socket) => {
    console.log(`[TunnelSnap] Live! Forwarding http://localhost:${TARGET_PORT} -> ${backendUrl}/live/${sessionId}`);
    console.log('[TunnelSnap] Press Ctrl+C to stop.\n');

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
          socket.write(Buffer.from([0x8a, 0x80, 0, 0, 0, 0]));
          continue;
        }
        if (opcode === 0x01) {
          try {
            const msg = JSON.parse(payload.toString('utf8'));
            if (msg.type === 'HTTP_REQUEST') {
              console.log(`  -> ${msg.method} ${msg.url}`);
              handleLocalRequest(msg, (resp) => {
                socket.write(buildFrame(JSON.stringify(resp)));
              });
            }
          } catch (e) {}
        }
      }
    });

    socket.on('close', () => {
      console.log('[TunnelSnap] Reconnecting in 2s...');
      setTimeout(() => connectWs(backendUrl, sessionId), 2000);
    });
    socket.on('error', () => {});
  });

  req.on('error', (err) => {
    console.error('[TunnelSnap] Connection error:', err.message);
    setTimeout(() => connectWs(backendUrl, sessionId), 3000);
  });
  req.end();
}

(async () => {
  console.log(`\n[TunnelSnap] Allocating ${DURATION_MINUTES}-min free tunnel for localhost:${TARGET_PORT}...`);
  try {
    const data = await postJson(`${BACKEND_URL}/api/tunnel/start`, {
      targetPort: TARGET_PORT,
      durationMinutes: DURATION_MINUTES,
      planName: 'TunnelSnap CLI'
    });
    if (!data.success || !data.sessionId) {
      throw new Error(data.error || 'Failed to allocate tunnel');
    }
    console.log(`\n  Public URL : ${data.url}`);
    console.log(`  Duration   : ${data.durationMinutes} minutes (Free)\n`);
    connectWs(BACKEND_URL, data.sessionId);
  } catch (err) {
    console.error('[TunnelSnap] Startup failed:', err.message);
    process.exit(1);
  }
})();
