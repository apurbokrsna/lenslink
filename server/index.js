import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { WebSocketServer } from 'ws';

import { ensureCertificate } from './certs.js';
import { Hub } from './hub.js';
import { formatNetworkName, listLanAddresses } from './network.js';
import { loadOrCreateToken, tokensMatch } from './session.js';
import { applySecurityHeaders, safeJoin, sendFile, sendHtml, sendJson, sendText } from './static.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(APP_ROOT, 'public');
const PACKAGE = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8'));
export const VERSION = PACKAGE.version;

const DEFAULT_HTTP_PORT = 8080;
const DEFAULT_HTTPS_PORT = 8443;

function parseIceServers(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('expected an array');
    return parsed
      .filter((item) => item && typeof item === 'object' && typeof item.urls === 'string')
      .slice(0, 8)
      .map((item) => ({ urls: item.urls, ...(typeof item.username === 'string' ? { username: item.username } : {}), ...(typeof item.credential === 'string' ? { credential: item.credential } : {}) }));
  } catch (error) {
    throw new Error(`LENS_ICE_SERVERS must be a JSON array of RTCIceServer objects (${error.message}).`);
  }
}

function isLoopbackHostHeader(hostHeader, port) {
  const match = /^(localhost|127\.0\.0\.1|\[::1\])(?::(\d+))?$/i.exec(String(hostHeader || ''));
  if (!match) return false;
  const headerPort = match[2] ? Number(match[2]) : 80;
  return headerPort === port;
}

function originMatchesHost(origin, hostHeader, protocol) {
  if (!origin) return true;
  try {
    const url = new URL(origin);
    return url.protocol === `${protocol}:` && url.host.toLowerCase() === String(hostHeader || '').toLowerCase();
  } catch {
    return false;
  }
}

function rejectUpgrade(socket, statusCode, statusText) {
  try {
    socket.write(`HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  } catch {
    // Socket already gone.
  }
  socket.destroy();
}

function authority(host, port, scheme) {
  const defaultPort = scheme === 'https' ? 443 : 80;
  return Number(port) === defaultPort ? host : `${host}:${port}`;
}

async function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve(server.address().port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  });
}

export async function createLensLinkServer(options = {}) {
  const log = typeof options.log === 'function' ? options.log : () => {};
  const dataDir = path.resolve(options.dataDir || process.env.LENS_DATA_DIR || path.join(APP_ROOT, 'data'));
  const requestedHttpPort = options.httpPort ?? (Number(process.env.LENS_HTTP_PORT) || DEFAULT_HTTP_PORT);
  const requestedHttpsPort = options.httpsPort ?? (Number(process.env.LENS_HTTPS_PORT) || DEFAULT_HTTPS_PORT);
  const httpHost = options.httpHost || '127.0.0.1';
  const httpsHost = options.httpsHost || '0.0.0.0';
  const hostname = options.hostname || os.hostname();
  const iceServers = options.iceServers || parseIceServers(process.env.LENS_ICE_SERVERS);

  if (!Number.isInteger(requestedHttpPort) || requestedHttpPort < 0 || requestedHttpPort > 65535) {
    throw new Error('Invalid HTTP port.');
  }
  if (!Number.isInteger(requestedHttpsPort) || requestedHttpsPort < 0 || requestedHttpsPort > 65535) {
    throw new Error('Invalid HTTPS port.');
  }

  const token = options.token || loadOrCreateToken(dataDir);
  const lanAddresses = options.lanAddresses || listLanAddresses();
  const cert = await ensureCertificate(
    dataDir,
    lanAddresses.map((entry) => entry.address),
    hostname,
  );

  let httpPortActual = requestedHttpPort;
  let httpsPortActual = requestedHttpsPort;

  const hub = new Hub({ iceServers, log });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false });

  wss.on('connection', (ws, req, meta) => {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });
    ws.on('error', () => {
      // 'close' handlers in the hub clean up; errors here are expected on abrupt disconnects.
    });

    const remoteAddress = req.socket.remoteAddress || '';
    if (meta.role === 'phone') {
      hub.attachPhone(ws, { remoteAddress, userAgent: req.headers['user-agent'] || '' });
    } else {
      hub.attachReceiver(ws, meta.kind, { remoteAddress, userAgent: req.headers['user-agent'] || '' });
    }
  });

  // ---- Loopback HTTP: dashboard, clean OBS feed, session API and receiver signaling ----
  const httpServer = http.createServer(async (req, res) => {
    applySecurityHeaders(res, { isHttps: false });
    try {
      const hostHeader = req.headers.host;
      if (!isLoopbackHostHeader(hostHeader, httpPortActual)) {
        return sendText(res, 403, 'LensLink only accepts local connections on this port.');
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        return sendText(res, 405, 'Method not allowed');
      }

      let url;
      try {
        url = new URL(req.url, 'http://127.0.0.1');
      } catch {
        return sendText(res, 400, 'Bad request');
      }
      const pathname = url.pathname;

      if (pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, name: 'lenslink', version: VERSION });
      }
      if (pathname === '/api/session') {
        return sendJson(res, 200, await buildSessionInfo());
      }
      if (pathname === '/favicon.ico') {
        res.writeHead(204);
        return res.end();
      }
      if (pathname === '/' || pathname === '/host' || pathname === '/host/' || pathname === '/host/index.html') {
        return sendFile(req, res, path.join(PUBLIC_DIR, 'host', 'index.html'));
      }
      if (pathname === '/host/manifest.webmanifest') {
        return sendFile(req, res, path.join(PUBLIC_DIR, 'host', 'manifest.webmanifest'));
      }
      if (pathname.startsWith('/host/')) {
        return serveFrom(req, res, path.join(PUBLIC_DIR, 'host'), pathname.slice('/host/'.length));
      }
      if (pathname === '/receive' || pathname === '/receive/' || pathname === '/receive/index.html') {
        return sendFile(req, res, path.join(PUBLIC_DIR, 'receive', 'index.html'));
      }
      if (pathname.startsWith('/receive/')) {
        return serveFrom(req, res, path.join(PUBLIC_DIR, 'receive'), pathname.slice('/receive/'.length));
      }
      if (pathname.startsWith('/assets/')) {
        return serveFrom(req, res, path.join(PUBLIC_DIR, 'assets'), pathname.slice('/assets/'.length));
      }
      if (pathname.startsWith('/icons/')) {
        return serveFrom(req, res, path.join(PUBLIC_DIR, 'icons'), pathname.slice('/icons/'.length));
      }
      return sendText(res, 404, 'Not found');
    } catch (error) {
      log(`http request error: ${error.stack || error.message}`);
      if (!res.headersSent) return sendText(res, 500, 'Internal server error');
      res.destroy();
    }
  });

  httpServer.on('upgrade', (req, socket, head) => {
    const reject = (code, reason) => rejectUpgrade(socket, code, reason);
    let url;
    try {
      url = new URL(req.url, 'http://127.0.0.1');
    } catch {
      return reject(400, 'Bad Request');
    }
    if (url.pathname !== '/ws') return reject(404, 'Not Found');
    if (!isLoopbackHostHeader(req.headers.host, httpPortActual)) return reject(403, 'Forbidden');
    if (url.searchParams.get('role') !== 'receiver') return reject(403, 'Forbidden');
    if (!originMatchesHost(req.headers.origin, req.headers.host, 'http')) return reject(403, 'Forbidden');

    const kind = url.searchParams.get('kind') === 'obs' ? 'obs' : 'host';
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, { role: 'receiver', kind });
    });
  });

  // ---- LAN HTTPS: phone capture page and phone signaling ----
  const httpsServer = https.createServer({ key: cert.key, cert: cert.cert }, async (req, res) => {
    applySecurityHeaders(res, { isHttps: true });
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        return sendText(res, 405, 'Method not allowed');
      }
      let url;
      try {
        url = new URL(req.url, 'https://localhost');
      } catch {
        return sendText(res, 400, 'Bad request');
      }
      const pathname = url.pathname;

      if (pathname === '/api/phone-check') {
        const provided = url.searchParams.get('t') || '';
        if (!tokensMatch(provided, token)) return sendJson(res, 401, { valid: false });
        return sendJson(res, 200, { valid: true, app: 'lenslink', version: VERSION });
      }
      if (pathname === '/favicon.ico') {
        res.writeHead(204);
        return res.end();
      }
      if (pathname === '/phone' || pathname === '/phone/' || pathname === '/phone/index.html') {
        return sendFile(req, res, path.join(PUBLIC_DIR, 'phone', 'index.html'));
      }
      if (pathname === '/phone/manifest.webmanifest') {
        return sendFile(req, res, path.join(PUBLIC_DIR, 'phone', 'manifest.webmanifest'));
      }
      if (pathname.startsWith('/phone/')) {
        return serveFrom(req, res, path.join(PUBLIC_DIR, 'phone'), pathname.slice('/phone/'.length));
      }
      if (pathname.startsWith('/assets/')) {
        return serveFrom(req, res, path.join(PUBLIC_DIR, 'assets'), pathname.slice('/assets/'.length));
      }
      if (pathname.startsWith('/icons/')) {
        return serveFrom(req, res, path.join(PUBLIC_DIR, 'icons'), pathname.slice('/icons/'.length));
      }
      if (pathname === '/') {
        return sendText(res, 200, 'LensLink phone endpoint. Open the pairing link shown on your PC.');
      }
      return sendText(res, 404, 'Not found');
    } catch (error) {
      log(`https request error: ${error.stack || error.message}`);
      if (!res.headersSent) return sendText(res, 500, 'Internal server error');
      res.destroy();
    }
  });

  httpsServer.on('upgrade', (req, socket, head) => {
    const reject = (code, reason) => rejectUpgrade(socket, code, reason);
    let url;
    try {
      url = new URL(req.url, 'https://localhost');
    } catch {
      return reject(400, 'Bad Request');
    }
    if (url.pathname !== '/ws') return reject(404, 'Not Found');
    if (url.searchParams.get('role') !== 'phone') return reject(403, 'Forbidden');
    if (!tokensMatch(url.searchParams.get('token') || '', token)) return reject(401, 'Unauthorized');
    if (!originMatchesHost(req.headers.origin, req.headers.host, 'https')) return reject(403, 'Forbidden');

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, { role: 'phone' });
    });
  });

  function serveFrom(req, res, rootDir, relativePath) {
    const filePath = safeJoin(rootDir, relativePath);
    if (!filePath) return sendText(res, 404, 'Not found');
    return sendFile(req, res, filePath);
  }

  // ---- Bind sockets ----
  try {
    httpPortActual = await listen(httpServer, requestedHttpPort, httpHost);
  } catch (error) {
    if (error.code === 'EADDRINUSE') {
      throw new Error(`Port ${requestedHttpPort} is already in use. Close the other app or set LENS_HTTP_PORT to a free port.`);
    }
    throw error;
  }
  try {
    httpsPortActual = await listen(httpsServer, requestedHttpsPort, httpsHost);
  } catch (error) {
    await closeServer(httpServer);
    if (error.code === 'EADDRINUSE') {
      throw new Error(`Port ${requestedHttpsPort} is already in use. Close the other app or set LENS_HTTPS_PORT to a free port.`);
    }
    throw error;
  }

  const startedAt = new Date().toISOString();
  let cachedQr = { url: '', dataUrl: '' };

  async function buildQr(url) {
    if (cachedQr.url === url && cachedQr.dataUrl) return cachedQr.dataUrl;
    const dataUrl = await QRCode.toDataURL(url, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 520,
      color: { dark: '#0c1210', light: '#ffffff' },
    });
    cachedQr = { url, dataUrl };
    return dataUrl;
  }

  async function buildSessionInfo() {
    const primary = lanAddresses[0] || null;
    const phoneUrls = lanAddresses.map((entry) => {
      const auth = authority(entry.address, httpsPortActual, 'https');
      return `https://${auth}/phone?t=${encodeURIComponent(token)}`;
    });
    const fallbackPhoneUrl = `https://${authority('localhost', httpsPortActual, 'https')}/phone?t=${encodeURIComponent(token)}`;
    const phoneUrl = phoneUrls[0] || fallbackPhoneUrl;
    const hostUrl = `http://${authority('127.0.0.1', httpPortActual, 'http')}`;
    const receiveUrl = `${hostUrl}/receive`;
    return {
      app: 'lenslink',
      version: VERSION,
      startedAt,
      hostUrl,
      phoneUrl,
      phoneUrls,
      fallbackPhoneUrl,
      receiveUrl,
      hasLan: Boolean(primary),
      primaryAddress: primary?.address || null,
      interfaceName: primary ? formatNetworkName(primary.name) : null,
      rawInterfaceName: primary?.name || null,
      lanAddresses: lanAddresses.map(({ address, name, private: isPrivate, virtual }) => ({ address, name, private: isPrivate, virtual })),
      httpPort: httpPortActual,
      httpsPort: httpsPortActual,
      qrDataUrl: await buildQr(phoneUrl),
    };
  }

  // ---- Heartbeat ----
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        // Ignore.
      }
    }
  }, 30_000);
  heartbeat.unref?.();

  async function close() {
    clearInterval(heartbeat);
    hub.close();
    for (const ws of wss.clients) {
      try {
        ws.terminate();
      } catch {
        // Ignore.
      }
    }
    wss.close();
    await Promise.all([closeServer(httpServer), closeServer(httpsServer)]);
  }

  return {
    token,
    hub,
    wss,
    httpServer,
    httpsServer,
    get httpPort() {
      return httpPortActual;
    },
    get httpsPort() {
      return httpsPortActual;
    },
    get session() {
      return buildSessionInfo();
    },
    close,
    certRegenerated: cert.regenerated,
  };
}

function openInBrowser(url) {
  try {
    let command;
    let args;
    if (process.platform === 'win32') {
      command = 'cmd';
      args = ['/c', 'start', '', url];
    } else if (process.platform === 'darwin') {
      command = 'open';
      args = [url];
    } else {
      command = 'xdg-open';
      args = [url];
    }
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
    child.unref();
  } catch {
    // Opening the browser is a convenience; the URL is printed in the terminal.
  }
}

function printBanner(session) {
  const line = '─'.repeat(64);
  console.log(`\n  LensLink ${session.version}  ·  your phone, now your webcam + mic\n  ${line}`);
  console.log(`  Dashboard    ${session.hostUrl}`);
  console.log(`  Phone link   ${session.phoneUrl}`);
  if (!session.hasLan) {
    console.log('\n  ⚠ No Wi-Fi/Ethernet address found. Connect this PC to the same Wi-Fi as');
    console.log('    your phone, then restart LensLink.');
  } else {
    console.log(`  Network      ${session.interfaceName} · ${session.primaryAddress}`);
    console.log('\n  Scan the QR code in the dashboard with your phone. The first visit shows');
    console.log('  a certificate warning: tap Advanced → Proceed (Chrome) or Show Details →');
    console.log('  visit this website (Safari). This happens once.');
  }
  console.log(`\n  OBS clean feed  ${session.receiveUrl}`);
  console.log(`  ${line}`);
  console.log('  Keep this window open while you use LensLink. Press Ctrl+C to stop.\n');
}

async function main() {
  const noOpen = process.env.LENS_NO_OPEN === '1' || process.argv.includes('--no-open');
  try {
    const app = await createLensLinkServer({});
    const session = await app.session;
    printBanner(session);
    if (app.certRegenerated) console.log('  (Generated a fresh HTTPS certificate for this network.)\n');
    if (!noOpen) openInBrowser(session.hostUrl);

    let closing = false;
    const shutdown = async () => {
      if (closing) return;
      closing = true;
      console.log('\n  Stopping LensLink…');
      await app.close();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } catch (error) {
    console.error(`\n  LensLink could not start: ${error.message}\n`);
    process.exitCode = 1;
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === path.resolve(__filename).toLowerCase();
if (isDirectRun) main();
