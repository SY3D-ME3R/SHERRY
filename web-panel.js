'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const PAIRING_DIR = path.join(ROOT, 'kingbadboitimewisher', 'pairing');
const requests = new Map();
const activeNumbers = new Map();
const ipWindows = new Map();
let server;

const STATIC = {
  '/banner.png': ['banner.png', 'image/png'],
  '/logo.png': ['logo.png', 'image/png']
};
function serveStatic(res, key) {
  const [name, type] = STATIC[key];
  fs.readFile(path.join(PUBLIC_DIR, name), (err, content) => {
    if (err) return sendJson(res, 404, { error: 'Not found.' });
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': content.length, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    res.end(content);
  });
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const resultPath = (jid) => path.join(PAIRING_DIR, `${jid}.pairing.json`);

function sendJson(res, status, data) {
  const body = Buffer.from(JSON.stringify(data));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  });
  res.end(body);
}

function getIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  // First entry = the real client. Last entry is the closest proxy (on Heroku
  // that is the shared router IP, so .pop() put every visitor in one bucket
  // and the 4/min limit hit everyone at once).
  if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim();
  return req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
}

function allowRequest(ip) {
  const now = Date.now();
  const record = ipWindows.get(ip) || { start: now, count: 0 };
  if (now - record.start > 60_000) {
    record.start = now;
    record.count = 0;
  }
  record.count += 1;
  ipWindows.set(ip, record);
  return record.count <= 4;
}

async function readJson(req, maxBytes = 2048) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (Buffer.byteLength(body) > maxBytes) throw new Error('Request body too large');
  }
  return JSON.parse(body || '{}');
}

function servePanel(res) {
  const file = path.join(PUBLIC_DIR, 'index.html');
  fs.readFile(file, (err, content) => {
    if (err) return sendJson(res, 500, { error: 'Web panel file is missing.' });
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': content.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:"
    });
    res.end(content);
  });
}

async function runPairing(request, jid) {
  try {
    const startpairing = require('./pair');
    await startpairing(jid);
    const file = resultPath(jid);
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline && !request.cancelled) {
      try {
        const result = JSON.parse(await fs.promises.readFile(file, 'utf8'));
        // Only accept results written by THIS attempt. An earlier attempt's
        // slow code-write could otherwise land after a retry started and
        // hand the user a stale (possibly invalidated) code.
        const writtenAt = result.timestamp ? new Date(result.timestamp).getTime() : 0;
        if (writtenAt && writtenAt < request.createdAt - 1000) { await sleep(400); continue; }
        if (result.number === jid) {
          if (result.code) {
            request.status = 'ready';
            request.code = result.code;
            request.expiresAt = Date.now() + 120_000;
            return;
          }
          if (result.alreadyLinked) {
            request.status = 'linked';
            request.message = 'This WhatsApp number is already linked.';
            return;
          }
          if (result.error) {
            request.status = 'failed';
            request.message = String(result.detail || result.error).slice(0, 220);
            return;
          }
        }
      } catch {}
      await sleep(400);
    }
    if (!request.cancelled && request.status === 'pending') {
      request.status = 'failed';
      request.message = 'Timed out waiting for WhatsApp. Check server network and try again.';
    }
  } catch (error) {
    request.status = 'failed';
    request.message = String(error.message || 'Pairing failed').slice(0, 220);
  } finally {
    if (request.status === 'ready') {
      setTimeout(() => { if (activeNumbers.get(jid) === request.id) activeNumbers.delete(jid); }, 120_000).unref();
    } else {
      activeNumbers.delete(jid);
    }
  }
}

function startWebPanel() {
  if (server) return server;
  const port = Number(process.env.PORT || process.env.WEB_PORT || 3000);
  server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) return servePanel(res);
      if (req.method === 'GET' && STATIC[url.pathname]) return serveStatic(res, url.pathname);
      if (req.method === 'GET' && url.pathname === '/api/health') return sendJson(res, 200, { ok: true, service: 'sherryXploit' });

      if (req.method === 'POST' && url.pathname === '/api/pair') {
        const ip = getIp(req);
        if (!allowRequest(ip)) return sendJson(res, 429, { error: 'Too many pairing attempts. Wait one minute.' });
        const body = await readJson(req);
        const number = String(body.number || '').replace(/[\s()+-]/g, '');
        if (!/^\d{7,15}$/.test(number) || number.startsWith('0')) {
          return sendJson(res, 400, { error: 'Enter a valid international WhatsApp number with country code, digits only.' });
        }
        const jid = `${number}@s.whatsapp.net`;
        const existingId = activeNumbers.get(jid);
        if (existingId) {
          const existing = requests.get(existingId);
          if (existing && existing.status === 'ready') {
            // A code is already waiting for this number — hand it over
            // instead of a dead 409 the user cannot recover from.
            return sendJson(res, 202, { requestId: existing.id, accessToken: existing.token, status: 'ready' });
          }
          return sendJson(res, 409, { error: 'A pairing request for this number is already running. Please wait a few seconds and try again.' });
        }
        if (activeNumbers.size >= 5) return sendJson(res, 503, { error: 'Pairing is busy right now. Please try again in a minute.' });

        const id = crypto.randomUUID();
        const token = crypto.randomBytes(24).toString('hex');
        const request = { id, token, jid, status: 'pending', createdAt: Date.now(), code: null, message: '', cancelled: false };
        requests.set(id, request);
        activeNumbers.set(jid, id);
        runPairing(request, jid);
        return sendJson(res, 202, { requestId: id, accessToken: token, status: 'pending' });
      }

      if (req.method === 'GET' && url.pathname === '/api/pair/status') {
        const id = url.searchParams.get('id');
        const token = req.headers['x-pair-token'];
        const request = requests.get(id);
        if (!request || !token || token !== request.token) return sendJson(res, 404, { error: 'Pairing request not found.' });
        if (Date.now() - request.createdAt > 5 * 60_000) {
          request.cancelled = true;
          try { require('./pair').cancelPairing(request.jid); } catch {}
          if (activeNumbers.get(request.jid) === request.id) activeNumbers.delete(request.jid);
          requests.delete(id);
          return sendJson(res, 410, { error: 'Pairing request expired. Start again.' });
        }
        if (request.status === 'ready' && request.jid) {
          try {
            const result = JSON.parse(await fs.promises.readFile(resultPath(request.jid), 'utf8'));
            if (result.linked) {
              request.status = 'linked';
              request.message = 'WhatsApp linked successfully. Your bot session is now active.';
              if (activeNumbers.get(request.jid) === request.id) activeNumbers.delete(request.jid);
            }
          } catch {}
          if (request.status === 'ready' && Date.now() >= request.expiresAt) {
            request.status = 'failed';
            request.message = 'Pairing code expired. Generate a new one.';
            try { require('./pair').cancelPairing(request.jid); } catch {}
            if (activeNumbers.get(request.jid) === request.id) activeNumbers.delete(request.jid);
          }
        }
        const payload = { status: request.status };
        if (request.status === 'ready') payload.code = request.code;
        if (request.message) payload.message = request.message;
        return sendJson(res, 200, payload);
      }

      sendJson(res, 404, { error: 'Not found.' });
    } catch (error) {
      sendJson(res, 400, { error: error.message || 'Bad request.' });
    }
  });
  server.listen(port, '0.0.0.0', () => console.log(`🌐 sherryXploit web pairing panel listening on port ${port}`));
  server.on('error', error => console.error('Web pairing panel error:', error.message));
  setInterval(() => {
    const now = Date.now();
    for (const [id, item] of requests) {
      if (now - item.createdAt > 5 * 60_000) {
        item.cancelled = true;
        if (item.status !== 'linked') {
          try { require('./pair').cancelPairing(item.jid); } catch {}
          if (activeNumbers.get(item.jid) === id) activeNumbers.delete(item.jid);
        }
        requests.delete(id);
      }
    }
    for (const [ip, item] of ipWindows) if (now - item.start > 10 * 60_000) ipWindows.delete(ip);
  }, 60_000).unref();
  return server;
}

function stopWebPanel() {
  if (!server) return;
  const current = server;
  server = null;
  current.close();
}

module.exports = { startWebPanel, stopWebPanel };
