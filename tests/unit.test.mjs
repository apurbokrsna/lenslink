import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { ensureCertificate } from '../server/certs.js';
import { sanitizeControl, sanitizePhoneInfo, sanitizePhoneState, sanitizeSignal } from '../server/hub.js';
import { formatNetworkName, listLanAddresses } from '../server/network.js';
import { isValidToken, loadOrCreateToken, tokensMatch } from '../server/session.js';

test('network: ranks real Wi-Fi/Ethernet ahead of virtual adapters and filters unusable addresses', () => {
  const interfaces = {
    'Loopback Pseudo-Interface 1': [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    'vEthernet (WSL)': [{ address: '172.24.16.1', family: 'IPv4', internal: false, netmask: '255.255.240.0' }],
    Tailscale: [{ address: '100.88.1.4', family: 'IPv4', internal: false, netmask: '255.255.255.255' }],
    'Wi-Fi': [{ address: '192.168.31.50', family: 'IPv4', internal: false, netmask: '255.255.255.0', mac: 'aa:bb:cc:dd:ee:ff' }],
    Ethernet: [
      { address: 'fe80::1', family: 'IPv6', internal: false },
      { address: '10.0.0.12', family: 'IPv4', internal: false, netmask: '255.255.255.0' },
    ],
    'Bluetooth Network Connection': [{ address: '169.254.10.2', family: 'IPv4', internal: false }],
  };
  const list = listLanAddresses(interfaces);
  assert.equal(list[0].address, '192.168.31.50');
  assert.equal(list[0].name, 'Wi-Fi');
  assert.equal(list.some((entry) => entry.address.startsWith('169.254.')), false);
  assert.equal(list.some((entry) => entry.address === '127.0.0.1'), false);
  assert.equal(list.some((entry) => entry.address.includes(':')), false);
  const virtualIndex = list.findIndex((entry) => entry.name === 'vEthernet (WSL)');
  const ethernetIndex = list.findIndex((entry) => entry.name === 'Ethernet');
  assert.ok(ethernetIndex > 0 && ethernetIndex < virtualIndex, 'Ethernet should rank before virtual adapters');
  assert.ok(list[virtualIndex].virtual);
  assert.equal(formatNetworkName('Wi-Fi'), 'Wi-Fi');
  assert.equal(formatNetworkName('WLAN 2'), 'Wi-Fi');
  assert.equal(formatNetworkName('Ethernet 3'), 'Ethernet 3');
});

test('session: token validation, comparisons and persistence', () => {
  assert.equal(isValidToken('abcdefghijklmnop'), true);
  assert.equal(isValidToken('short'), false);
  assert.equal(isValidToken('has spaces in it 1234'), false);
  assert.equal(tokensMatch('abcdefghijklmnop', 'abcdefghijklmnop'), true);
  assert.equal(tokensMatch('abcdefghijklmnop', 'abcdefghijklmnoq'), false);
  assert.equal(tokensMatch('abcdefghijklmnop', 'short'), false);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lenslink-session-'));
  const previous = process.env.LENS_TOKEN;
  try {
    delete process.env.LENS_TOKEN;
    const first = loadOrCreateToken(dir);
    assert.equal(isValidToken(first), true);
    assert.equal(loadOrCreateToken(dir), first, 'token should survive a restart');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8')).token, first);

    fs.writeFileSync(path.join(dir, 'session.json'), '{not json');
    const recovered = loadOrCreateToken(dir);
    assert.equal(isValidToken(recovered), true);

    process.env.LENS_TOKEN = 'a_custom_token_1234567890';
    assert.equal(loadOrCreateToken(dir), 'a_custom_token_1234567890');
    process.env.LENS_TOKEN = 'too-short';
    assert.throws(() => loadOrCreateToken(dir), /LENS_TOKEN/);
  } finally {
    if (previous === undefined) delete process.env.LENS_TOKEN;
    else process.env.LENS_TOKEN = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('certificates: generated with LAN IP SANs and regenerated when the IP changes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lenslink-cert-'));
  try {
    const first = await ensureCertificate(dir, ['192.168.50.10'], 'test-pc');
    assert.equal(first.regenerated, true);
    assert.match(first.key, /PRIVATE KEY/);
    const x509 = new crypto.X509Certificate(first.cert);
    assert.match(x509.subjectAltName || '', /192\.168\.50\.10/);
    assert.match(x509.subjectAltName || '', /127\.0\.0\.1/);
    assert.equal(x509.verify(x509.publicKey), true);

    const reused = await ensureCertificate(dir, ['192.168.50.10'], 'test-pc');
    assert.equal(reused.regenerated, false);
    assert.equal(reused.cert, first.cert);

    const changed = await ensureCertificate(dir, ['192.168.50.11'], 'test-pc');
    assert.equal(changed.regenerated, true);
    const x509Changed = new crypto.X509Certificate(changed.cert);
    assert.match(x509Changed.subjectAltName || '', /192\.168\.50\.11/);
    assert.doesNotMatch(x509Changed.subjectAltName || '', /192\.168\.50\.10/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('signaling sanitizers: preserve SDP bytes, validate candidates, controls and state', () => {
  const sdp = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=ssrc:123 msid:abc def\r\n';
  const offer = sanitizeSignal({ kind: 'offer', sdp, pcId: 'pc-1' }, ['offer']);
  assert.deepEqual(offer, { kind: 'offer', sdp, pcId: 'pc-1' });
  assert.equal(offer.sdp.endsWith('\r\n'), true, 'trailing CRLF must be preserved');

  assert.equal(sanitizeSignal({ kind: 'offer', sdp: '   ', pcId: 'pc-1' }, ['offer']), null);
  assert.equal(sanitizeSignal({ kind: 'offer', sdp, pcId: '' }, ['offer']), null);
  assert.equal(sanitizeSignal({ kind: 'answer', sdp, pcId: 'pc-1' }, ['offer']), null);
  assert.equal(sanitizeSignal({ kind: 'offer', sdp: 'x'.repeat(60_001), pcId: 'pc-1' }, ['offer']), null);

  const candidate = sanitizeSignal(
    { kind: 'candidate', pcId: 'pc-1', candidate: { candidate: 'candidate:1 1 udp 1 192.168.1.2 5000 typ host', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'abcd' } },
    ['candidate'],
  );
  assert.equal(candidate.kind, 'candidate');
  assert.equal(candidate.candidate.sdpMid, '0');
  assert.equal(candidate.candidate.sdpMLineIndex, 0);
  assert.deepEqual(sanitizeSignal({ kind: 'candidate', pcId: 'pc-1', candidate: null }, ['candidate']), {
    kind: 'candidate',
    candidate: null,
    pcId: 'pc-1',
  });

  assert.deepEqual(sanitizeControl({ action: 'set-mic-muted', value: true }), { action: 'set-mic-muted', value: true });
  assert.deepEqual(sanitizeControl({ action: 'set-video-enabled', value: false }), { action: 'set-video-enabled', value: false });
  assert.deepEqual(sanitizeControl({ action: 'flip-camera', extra: 'ignored' }), { action: 'flip-camera' });
  assert.equal(sanitizeControl({ action: 'set-mic-muted', value: 'yes' }), null);
  assert.equal(sanitizeControl({ action: 'set-quality', value: '8k' }), null);
  assert.equal(sanitizeControl({ action: 'run-shell' }), null);

  assert.deepEqual(sanitizePhoneInfo({ name: '  Pixel 8  ', platform: 'Android', browser: 'Chrome 141', secret: 'x' }), {
    name: 'Pixel 8',
    platform: 'Android',
    browser: 'Chrome 141',
  });

  const state = sanitizePhoneState({
    streaming: true,
    cameraFacing: 'back',
    quality: '1080p',
    hasAudio: true,
    peersConnected: 99,
    bitrateKbps: -5,
    fps: 29.97,
    width: 1920,
    height: 1080,
    transport: 'direct',
    injected: '<script>',
  });
  assert.equal(state.streaming, true);
  assert.equal(state.cameraFacing, 'back');
  assert.equal(state.quality, '1080p');
  assert.equal(state.peersConnected, 32);
  assert.equal(state.bitrateKbps, 0);
  assert.equal(state.fps, 30);
  assert.equal(state.injected, undefined);
  assert.equal(sanitizePhoneState({ cameraFacing: 'sideways', quality: '8k', transport: 'carrier-pigeon' }).cameraFacing, 'unknown');
  assert.equal(sanitizePhoneState({ cameraFacing: 'sideways', quality: '8k', transport: 'carrier-pigeon' }).quality, '720p');
  assert.equal(sanitizePhoneState(null).videoEnabled, true);
});
