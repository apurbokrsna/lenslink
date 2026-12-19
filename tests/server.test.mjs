import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';

import { createLensLinkServer } from '../server/index.js';

const TOKEN = 'test_token_1234567890abcdef';
let app;
let dataDir;
let httpPort;
let httpsPort;
let hostOrigin;
let phoneOrigin;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function request({ protocol = 'http:', port, path: requestPath = '/', method = 'GET', headers = {} }) {
  const transport = protocol === 'https:' ? https : http;
  const mergedHeaders = { ...headers };
  if (method !== 'GET' && method !== 'HEAD' && mergedHeaders['Content-Length'] === undefined) mergedHeaders['Content-Length'] = '0';
  return new Promise((resolve, reject) => {
    const req = transport.request(
      { host: '127.0.0.1', port, path: requestPath, method, headers: mergedHeaders, rejectUnauthorized: false },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', (error) => reject(new Error(`${method} ${protocol}//127.0.0.1:${port}${requestPath}: ${error.message}`)));
    req.end();
  });
}

function expectWsRejected(url, options) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, options);
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error(`Timed out expecting rejection from ${url}`));
    }, 4000);
    ws.on('unexpected-response', (req, res) => {
      clearTimeout(timer);
      const status = res.statusCode;
      res.resume();
      ws.terminate();
      resolve(status);
    });
    ws.on('open', () => {
      clearTimeout(timer);
      ws.terminate();
      reject(new Error('Expected the WebSocket upgrade to be rejected, but it connected'));
    });
    ws.on('error', () => {});
  });
}

class Client {
  constructor(url, options) {
    this.ws = new WebSocket(url, options);
    this.queue = [];
    this.waiters = [];
    this.closeInfo = new Promise((resolve) => {
      this.ws.on('close', (code, reason) => resolve({ code, reason: Buffer.from(reason || '').toString() }));
    });
    this.ws.on('error', () => {});
    this.ws.on('message', (data) => {
      let message;
      try {
        message = JSON.parse(data.toString());
      } catch {
        return;
      }
      this.deliver(message);
    });
  }

  whenOpen() {
    if (this.ws.readyState === WebSocket.OPEN) return Promise.resolve(this);
    return new Promise((resolve, reject) => {
      this.ws.once('open', () => resolve(this));
      this.ws.once('error', reject);
    });
  }

  deliver(message) {
    const index = this.waiters.findIndex((waiter) => waiter.predicate(message));
    if (index >= 0) {
      const [waiter] = this.waiters.splice(index, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(message);
      return;
    }
    this.queue.push(message);
  }

  waitFor(predicate, label = 'message', timeout = 5000) {
    const index = this.queue.findIndex(predicate);
    if (index >= 0) return Promise.resolve(this.queue.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = {
        predicate,
        resolve,
        timer: setTimeout(() => {
          const position = this.waiters.indexOf(waiter);
          if (position >= 0) this.waiters.splice(position, 1);
          reject(new Error(`Timed out waiting for ${label}. Queued messages: ${JSON.stringify(this.queue).slice(0, 600)}`));
        }, timeout),
      };
      this.waiters.push(waiter);
    });
  }

  send(message) {
    this.ws.send(JSON.stringify(message));
  }

  close(code = 1000) {
    try {
      this.ws.close(code);
    } catch {
      // Ignore.
    }
  }
}

async function connectReceiver(kind = 'host') {
  const client = new Client(`ws://127.0.0.1:${httpPort}/ws?role=receiver&kind=${kind}`, {
    headers: { Origin: hostOrigin },
  });
  await client.whenOpen();
  client.welcome = await client.waitFor((message) => message.type === 'welcome', 'receiver welcome');
  return client;
}

async function connectPhone() {
  const client = new Client(`wss://127.0.0.1:${httpsPort}/ws?role=phone&token=${encodeURIComponent(TOKEN)}`, {
    headers: { Origin: phoneOrigin },
    rejectUnauthorized: false,
  });
  await client.whenOpen();
  client.welcome = await client.waitFor((message) => message.type === 'welcome', 'phone welcome');
  return client;
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lenslink-server-'));
  app = await createLensLinkServer({
    dataDir,
    token: TOKEN,
    httpPort: 0,
    httpsPort: 0,
    httpHost: '127.0.0.1',
    httpsHost: '127.0.0.1',
    hostname: 'test-pc',
    lanAddresses: [{ address: '192.168.77.10', name: 'Wi-Fi', private: true, virtual: false }],
    iceServers: [{ urls: 'stun:stun.example.test:3478' }],
    log: () => {},
  });
  httpPort = app.httpPort;
  httpsPort = app.httpsPort;
  hostOrigin = `http://127.0.0.1:${httpPort}`;
  phoneOrigin = `https://127.0.0.1:${httpsPort}`;
});

after(async () => {
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('dashboard API, static assets and host-header protections', async () => {
  const health = await request({ port: httpPort, path: '/api/health' });
  assert.equal(health.status, 200);
  assert.deepEqual(JSON.parse(health.body), { ok: true, name: 'lenslink', version: '1.0.0' });

  const sessionResponse = await request({ port: httpPort, path: '/api/session' });
  assert.equal(sessionResponse.status, 200);
  assert.equal(sessionResponse.headers['cache-control'], 'no-store');
  const session = JSON.parse(sessionResponse.body);
  assert.equal(session.app, 'lenslink');
  assert.equal(session.phoneUrl, `https://192.168.77.10:${httpsPort}/phone?t=${TOKEN}`);
  assert.equal(session.receiveUrl, `${hostOrigin}/receive`);
  assert.equal(session.hasLan, true);
  assert.equal(session.interfaceName, 'Wi-Fi');
  assert.equal(session.primaryAddress, '192.168.77.10');
  assert.equal(session.qrDataUrl.startsWith('data:image/png;base64,'), true);
  assert.equal(session.token, undefined, 'the session API should not expose the raw token');

  const hostPage = await request({ port: httpPort, path: '/' });
  assert.equal(hostPage.status, 200);
  assert.match(hostPage.headers['content-type'], /text\/html/);
  assert.match(hostPage.headers['content-security-policy'], /default-src 'self'/);
  assert.match(hostPage.body, /LensLink/);

  const receivePage = await request({ port: httpPort, path: '/receive' });
  assert.equal(receivePage.status, 200);
  assert.match(receivePage.body, /LensLink Clean Feed/);

  const phonePageViaHttps = await request({ protocol: 'https:', port: httpsPort, path: '/phone' });
  assert.equal(phonePageViaHttps.status, 200);
  assert.match(phonePageViaHttps.headers['strict-transport-security'], /max-age=/);
  assert.match(phonePageViaHttps.body, /Become the/);

  for (const assetPath of ['/assets/icons.js', '/host/host.css', '/host/host.js', '/host/manifest.webmanifest', '/icons/icon-192.png', '/receive/receive.js']) {
    const asset = await request({ port: httpPort, path: assetPath });
    assert.equal(asset.status, 200, `${assetPath} should be served over HTTP`);
  }
  for (const assetPath of ['/phone/phone.css', '/phone/phone.js', '/phone/manifest.webmanifest', '/assets/icons.js', '/icons/icon-192.png']) {
    const asset = await request({ protocol: 'https:', port: httpsPort, path: assetPath });
    assert.equal(asset.status, 200, `${assetPath} should be served over HTTPS`);
  }
  // The dashboard and receiver scripts are not exposed on the LAN HTTPS listener.
  assert.equal((await request({ protocol: 'https:', port: httpsPort, path: '/host/host.js' })).status, 404);
  assert.equal((await request({ protocol: 'https:', port: httpsPort, path: '/receive/receive.js' })).status, 404);
  assert.equal((await request({ port: httpPort, path: '/phone/phone.js' })).status, 404);

  // Host-header allowlist blocks DNS-rebinding style requests.
  const badHost = await request({ port: httpPort, path: '/api/session', headers: { Host: `evil.example:${httpPort}` } });
  assert.equal(badHost.status, 403);
  const badHostPage = await request({ port: httpPort, path: '/', headers: { Host: `192.168.77.18:${httpPort}` } });
  assert.equal(badHostPage.status, 403);

  // Path traversal, missing files and unsupported methods.
  assert.equal((await request({ port: httpPort, path: '/assets/%2e%2e/%2e%2e/package.json' })).status, 404);
  assert.equal((await request({ port: httpPort, path: '/assets/..%5c..%5cpackage.json' })).status, 404);
  assert.equal((await request({ port: httpPort, path: '/assets/does-not-exist.js' })).status, 404);
  assert.equal((await request({ port: httpPort, path: '/', method: 'POST' })).status, 405);
  assert.equal((await request({ protocol: 'https:', port: httpsPort, path: '/', method: 'POST' })).status, 405);
});

test('phone-check API validates tokens over HTTPS only', async () => {
  const ok = await request({ protocol: 'https:', port: httpsPort, path: `/api/phone-check?t=${TOKEN}` });
  assert.equal(ok.status, 200);
  assert.deepEqual(JSON.parse(ok.body), { valid: true, app: 'lenslink', version: '1.0.0' });

  const bad = await request({ protocol: 'https:', port: httpsPort, path: '/api/phone-check?t=wrong_token_1234567890' });
  assert.equal(bad.status, 401);
  assert.deepEqual(JSON.parse(bad.body), { valid: false });

  const missing = await request({ protocol: 'https:', port: httpsPort, path: '/api/phone-check' });
  assert.equal(missing.status, 401);

  const viaHttp = await request({ port: httpPort, path: `/api/phone-check?t=${TOKEN}` });
  assert.equal(viaHttp.status, 404);
});

test('WebSocket upgrades reject untrusted origins, roles and tokens', async () => {
  // Cross-site page trying to control the localhost receiver.
  assert.equal(
    await expectWsRejected(`ws://127.0.0.1:${httpPort}/ws?role=receiver&kind=host`, { headers: { Origin: 'http://evil.example' } }),
    403,
  );
  // Phone role must not be available on the loopback HTTP listener.
  assert.equal(
    await expectWsRejected(`ws://127.0.0.1:${httpPort}/ws?role=phone`, { headers: { Origin: hostOrigin } }),
    403,
  );
  // Invalid token.
  assert.equal(
    await expectWsRejected(`wss://127.0.0.1:${httpsPort}/ws?role=phone&token=wrong`, {
      headers: { Origin: phoneOrigin },
      rejectUnauthorized: false,
    }),
    401,
  );
  // Receiver role must not be available on the LAN HTTPS listener.
  assert.equal(
    await expectWsRejected(`wss://127.0.0.1:${httpsPort}/ws?role=receiver&kind=host&token=${TOKEN}`, {
      headers: { Origin: phoneOrigin },
      rejectUnauthorized: false,
    }),
    403,
  );
  // Valid token but Origin doesn't match Host.
  assert.equal(
    await expectWsRejected(`wss://127.0.0.1:${httpsPort}/ws?role=phone&token=${TOKEN}`, {
      headers: { Origin: 'https://evil.example' },
      rejectUnauthorized: false,
    }),
    403,
  );
});

test('signaling relay: sanitized phone state, exact SDP, controls, receivers and OBS role', async () => {
  const host = await connectReceiver('host');
  assert.match(host.welcome.receiverId, /^host-/);
  assert.equal(host.welcome.phoneOnline, false);
  assert.deepEqual(host.welcome.iceServers, [{ urls: 'stun:stun.example.test:3478' }]);

  const phone = await connectPhone();
  assert.equal(phone.welcome.role, 'phone');
  assert.deepEqual(phone.welcome.receivers, [{ id: host.welcome.receiverId, kind: 'host' }]);

  const onlineStatus = await host.waitFor((message) => message.type === 'phone-status');
  assert.equal(onlineStatus.online, true);

  // Phone hello is sanitized.
  phone.send({ type: 'phone-hello', info: { name: '  Pixel 8  ', platform: 'Android', browser: 'Chrome 141', admin: true } });
  const info = await host.waitFor((message) => message.type === 'phone-info');
  assert.deepEqual(info.info, { name: 'Pixel 8', platform: 'Android', browser: 'Chrome 141' });

  // Phone state is sanitized and cached for late receivers.
  phone.send({
    type: 'phone-state',
    state: { streaming: true, quality: 'garbage', cameraFacing: 'back', hasAudio: true, peersConnected: 1, peersTotal: 1, width: 1280, height: 720, transport: 'direct', extra: 'drop-me' },
  });
  const state = await host.waitFor((message) => message.type === 'phone-state');
  assert.equal(state.state.quality, '720p');
  assert.equal(state.state.cameraFacing, 'back');
  assert.equal(state.state.extra, undefined);

  // SDP must reach the receiver byte-for-byte (trailing CRLF included).
  const offerSdp = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=ssrc:42 msid:abc def\r\n';
  phone.send({ type: 'signal', to: host.welcome.receiverId, data: { kind: 'offer', sdp: offerSdp, pcId: 'pc-1' } });
  const offer = await host.waitFor((message) => message.type === 'signal' && message.data.kind === 'offer');
  assert.equal(offer.from, 'phone');
  assert.equal(offer.data.sdp, offerSdp);
  assert.equal(offer.data.pcId, 'pc-1');

  phone.send({
    type: 'signal',
    to: host.welcome.receiverId,
    data: { kind: 'candidate', pcId: 'pc-1', candidate: { candidate: 'candidate:1 1 udp 1 192.168.77.10 5000 typ host', sdpMid: '0', sdpMLineIndex: 0 } },
  });
  const phoneCandidate = await host.waitFor((message) => message.type === 'signal' && message.data.kind === 'candidate');
  assert.equal(phoneCandidate.data.candidate.candidate, 'candidate:1 1 udp 1 192.168.77.10 5000 typ host');

  const answerSdp = 'v=0\r\no=- 9 9 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';
  host.send({ type: 'signal', data: { kind: 'answer', sdp: answerSdp, pcId: 'pc-1' } });
  const answer = await phone.waitFor((message) => message.type === 'signal' && message.data.kind === 'answer');
  assert.equal(answer.from, host.welcome.receiverId);
  assert.equal(answer.data.sdp, answerSdp);

  host.send({ type: 'signal', data: { kind: 'candidate', pcId: 'pc-1', candidate: null } });
  const endOfCandidates = await phone.waitFor((message) => message.type === 'signal' && message.data.kind === 'candidate');
  assert.equal(endOfCandidates.from, host.welcome.receiverId);
  assert.equal(endOfCandidates.data.candidate, null);

  // A late OBS receiver gets cached state and an independent peer id.
  const obs = await connectReceiver('obs');
  assert.match(obs.welcome.receiverId, /^obs-/);
  assert.equal(obs.welcome.phoneOnline, true);
  assert.equal(obs.welcome.phoneInfo.name, 'Pixel 8');
  assert.equal(obs.welcome.phoneState.width, 1280);
  const obsJoined = await phone.waitFor((message) => message.type === 'receiver-joined');
  assert.deepEqual(obsJoined.receiver, { id: obs.welcome.receiverId, kind: 'obs' });
  const hostReceivers = await host.waitFor((message) => message.type === 'receivers' && message.receivers.length === 2);
  assert.deepEqual(hostReceivers.receivers.map((receiver) => receiver.kind).sort(), ['host', 'obs']);

  // OBS receivers are view-only: their control messages are ignored.
  obs.send({ type: 'control', action: 'set-mic-muted', value: true });
  host.send({ type: 'control', action: 'set-mic-muted', value: false });
  host.send({ type: 'control', action: 'hack-the-planet' });
  host.send({ type: 'control', action: 'flip-camera' });
  const ignoredControl = await phone.waitFor((message) => message.type === 'control');
  assert.deepEqual(ignoredControl, { type: 'control', action: 'set-mic-muted', value: false });
  const flipControl = await phone.waitFor((message) => message.type === 'control');
  assert.deepEqual(flipControl, { type: 'control', action: 'flip-camera' });

  obs.send({ type: 'signal', data: { kind: 'candidate', pcId: 'obs-pc', candidate: { candidate: 'candidate:2 1 udp 1 192.168.77.10 6000 typ host', sdpMid: '0', sdpMLineIndex: 0 } } });
  const obsSignal = await phone.waitFor((message) => message.type === 'signal' && message.from === obs.welcome.receiverId);
  assert.equal(obsSignal.data.pcId, 'obs-pc');

  // Leaving cleans up both directions.
  obs.close();
  const left = await phone.waitFor((message) => message.type === 'receiver-left');
  assert.equal(left.receiverId, obs.welcome.receiverId);
  const remaining = await host.waitFor((message) => message.type === 'receivers' && message.receivers.length === 1);
  assert.equal(remaining.receivers[0].id, host.welcome.receiverId);

  phone.close();
  const offline = await host.waitFor((message) => message.type === 'phone-status' && message.online === false);
  assert.equal(offline.online, false);
  host.close();
  await delay(80);
});

test('a second phone replaces the first and inherits the same receivers', async () => {
  const host = await connectReceiver('host');
  const phoneA = await connectPhone();
  await host.waitFor((message) => message.type === 'phone-status' && message.online === true);

  phoneA.send({ type: 'phone-hello', info: { name: 'Old Phone', platform: 'Android', browser: 'Chrome 140' } });
  await host.waitFor((message) => message.type === 'phone-info' && message.info.name === 'Old Phone');

  const phoneB = await connectPhone();
  const closedA = await phoneA.closeInfo;
  assert.equal(closedA.code, 4001);
  assert.equal(phoneB.welcome.role, 'phone');

  const replaced = await host.waitFor((message) => message.type === 'phone-status' && message.online === true && message.info === null);
  assert.equal(replaced.online, true);

  phoneB.send({ type: 'phone-hello', info: { name: 'New Phone', platform: 'Android', browser: 'Chrome 141' } });
  const newInfo = await host.waitFor((message) => message.type === 'phone-info' && message.info.name === 'New Phone');
  assert.equal(newInfo.info.name, 'New Phone');

  phoneB.close();
  host.close();
  await delay(80);
});
