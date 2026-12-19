// End-to-end check: real Chrome with a fake camera/microphone, real WebRTC,
// the dashboard, the phone page and the OBS clean feed.
// Run with: npm run test:e2e
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

import { createLensLinkServer } from '../server/index.js';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const chromePath = CHROME_CANDIDATES.find((candidate) => fs.existsSync(candidate));
if (!chromePath) {
  console.error('Chrome or Edge was not found. Set CHROME_PATH to run the end-to-end test.');
  process.exit(1);
}

const resultsDir = path.resolve('test-results', 'e2e');
fs.rmSync(resultsDir, { recursive: true, force: true });
fs.mkdirSync(resultsDir, { recursive: true });

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lenslink-e2e-'));
const errors = { host: [], phone: [], obs: [] };
let app = null;
let browser = null;
let passed = 0;

function check(condition, message) {
  assert.ok(condition, message);
  passed += 1;
  console.log(`  ✓ ${message}`);
}

function watch(page, name) {
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      const line = `[${name}] ${message.type()}: ${message.text()}`;
      errors[name].push(line);
      console.log(`  ! ${line}`);
    }
  });
  page.on('pageerror', (error) => {
    const line = `[${name}] pageerror: ${error.message}`;
    errors[name].push(line);
    console.log(`  ! ${line}`);
  });
}

async function shot(page, name, options = {}) {
  await page.screenshot({ path: path.join(resultsDir, name), ...options });
}

async function main() {
  console.log('Starting LensLink server in-process…');
  app = await createLensLinkServer({
    dataDir: tempDir,
    token: 'e2e_token_1234567890abcdef',
    httpPort: 0,
    httpsPort: 0,
    httpHost: '127.0.0.1',
    httpsHost: '127.0.0.1',
    hostname: 'e2e-pc',
    lanAddresses: [{ address: '127.0.0.1', name: 'Wi-Fi', private: false, virtual: false }],
    log: () => {},
  });
  const session = await app.session;
  const hostBase = session.hostUrl;
  const httpsBase = `https://127.0.0.1:${app.httpsPort}`;
  const phoneUrl = session.phoneUrl;

  browser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      '--ignore-certificate-errors',
      '--disable-features=WebRtcHideLocalIpsWithMdns',
    ],
  });

  // ---------- Dashboard (waiting) ----------
  console.log('\nDashboard: waiting state & virtual mic detection');
  const hostCtx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  await hostCtx.addInitScript(() => {
    // Simulate a PC with VB-CABLE installed so the virtual-mic UI can be exercised.
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices) return;
    const originalEnumerate = mediaDevices.enumerateDevices.bind(mediaDevices);
    mediaDevices.enumerateDevices = async () => {
      const devices = await originalEnumerate();
      return [
        ...devices.filter((device) => device.kind !== 'audiooutput'),
        { kind: 'audiooutput', label: 'Fake Default Audio Output', deviceId: 'default', groupId: 'g0' },
        { kind: 'audiooutput', label: 'Speakers (Realtek Audio)', deviceId: 'speakers-id', groupId: 'g1' },
        { kind: 'audiooutput', label: 'CABLE Input (VB-Audio Virtual Cable)', deviceId: 'cable-input-id', groupId: 'g2' },
      ];
    };
    const originalSetSinkId = HTMLMediaElement.prototype.setSinkId;
    HTMLMediaElement.prototype.setSinkId = async function setSinkId(id) {
      if (id === 'cable-input-id' || id === 'speakers-id' || id === 'default' || id === '') {
        this.dataset.fakeSink = id;
        return;
      }
      return originalSetSinkId.call(this, id);
    };
  });

  const host = await hostCtx.newPage();
  watch(host, 'host');
  await host.goto(hostBase, { waitUntil: 'domcontentloaded' });
  await host.waitForFunction(() => document.querySelector('#status-text')?.textContent === 'Waiting for phone', null, { timeout: 10000 });
  await host.waitForFunction(() => document.querySelector('#cable-check')?.textContent === 'CABLE Input found', null, { timeout: 8000 });
  await host.waitForTimeout(300);

  check((await host.textContent('#status-text')) === 'Waiting for phone', 'dashboard starts in the waiting state');
  check((await host.getAttribute('#status-pill', 'data-state')) === 'waiting', 'status pill shows waiting');
  check((await host.$eval('#qr-image', (img) => img.src.startsWith('data:image/png;base64,'))) === true, 'pairing QR code is rendered');
  check((await host.textContent('#phone-url')).startsWith(`${httpsBase}/phone?t=`), 'pairing link contains the HTTPS phone URL');
  check((await host.textContent('#qr-network-label')).includes('127.0.0.1'), 'network chip shows the LAN address');
  check((await host.$eval('#audio-output', (select) => select.options[select.selectedIndex]?.textContent)).includes('CABLE Input'), 'detected virtual mic is pre-selected as the audio output');
  check((await host.textContent('#cable-check')) === 'CABLE Input found', 'Calls tab detects CABLE Input');
  check((await host.$eval('#calls-route-audio', (button) => button.disabled)) === true, 'virtual-mic routing waits for a phone');
  await shot(host, '01-host-waiting.png');

  // ---------- Phone onboarding & live ----------
  console.log('\nPhone: onboarding, camera + mic capture and WebRTC offer');
  const phoneCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    ignoreHTTPSErrors: true,
  });
  const phone = await phoneCtx.newPage();
  watch(phone, 'phone');
  await phone.goto(phoneUrl, { waitUntil: 'domcontentloaded' });
  await phone.waitForFunction(() => !document.querySelector('#start-btn').disabled, null, { timeout: 10000 });
  check((await phone.textContent('#onboarding-title')).includes('Become the'), 'phone onboarding page loads with the valid token');
  await shot(phone, '02-phone-onboarding.png');

  await phone.click('#start-btn');
  await phone.waitForFunction(() => document.querySelector('#live-pill-text')?.textContent === 'Live on PC', null, { timeout: 25000 });
  check((await phone.getAttribute('#live-pill', 'data-state')) === 'live', 'phone reports Live on PC after WebRTC connects');
  check((await phone.$eval('#onboarding', (node) => node.hidden)) === true, 'onboarding hides while sharing');
  check((await phone.$eval('#local-video', (video) => video.videoWidth > 0)) === true, 'local camera preview is playing');
  await phone.waitForTimeout(700);
  await shot(phone, '03-phone-live.png');

  // ---------- Dashboard (live) ----------
  console.log('\nDashboard: live preview, remote controls and metrics');
  await host.waitForFunction(() => document.querySelector('#status-text')?.textContent === 'Live on this PC', null, { timeout: 25000 });
  await host.waitForFunction(() => {
    const video = document.querySelector('#remote-video');
    return video && video.videoWidth > 0 && video.readyState >= 2;
  }, null, { timeout: 25000 });
  await host.waitForTimeout(2500);

  const liveSnapshot = await host.evaluate(() => ({
    pill: document.querySelector('#status-pill').dataset.state,
    activeTab: document.querySelector('.side-tab.is-active')?.dataset.tab,
    panelTitle: document.querySelector('#live-panel-title').textContent,
    resolution: document.querySelector('#stat-resolution').textContent,
    fps: document.querySelector('#stat-fps').textContent,
    bitrate: document.querySelector('#stat-bitrate').textContent,
    transport: document.querySelector('#stat-transport').textContent,
    camera: document.querySelector('#stat-camera').textContent,
    signal: document.querySelector('#signal-label').textContent,
    chips: [...document.querySelectorAll('.stage-chips .glass-chip')].map((node) => node.textContent),
    video: { width: document.querySelector('#remote-video').videoWidth, height: document.querySelector('#remote-video').videoHeight },
    audioSwitchDisabled: document.querySelector('#audio-switch').disabled,
    audioLevel: parseFloat(document.querySelector('#audio-level-fill').dataset.level || '0'),
    toolbarVisible: !document.querySelector('#stage-toolbar').hidden,
    overlayHidden: document.querySelector('#connect-overlay').hidden,
  }));
  check(liveSnapshot.pill === 'live', 'dashboard status pill switches to live');
  check(liveSnapshot.overlayHidden === true && liveSnapshot.toolbarVisible === true, 'waiting overlay is replaced by the live stage and toolbar');
  check(liveSnapshot.activeTab === 'live', 'sidebar automatically switches to the Live tab');
  check(liveSnapshot.panelTitle === 'Streaming live', 'Live panel title reports streaming');
  check(/^\d+ × \d+$/.test(liveSnapshot.resolution), `resolution stat is populated (${liveSnapshot.resolution})`);
  check(/^\d+ fps$/.test(liveSnapshot.fps), `frame rate stat is populated (${liveSnapshot.fps})`);
  check(liveSnapshot.bitrate !== '—' && liveSnapshot.bitrate.includes('bps'), `bitrate stat is populated (${liveSnapshot.bitrate})`);
  check(liveSnapshot.transport === 'Direct · LAN', 'transport reports a direct LAN connection');
  check(liveSnapshot.camera !== '—', 'camera stat is populated');
  check(liveSnapshot.chips.length === 3 && liveSnapshot.chips[2].startsWith('RTT'), 'stage chips show quality, fps and RTT');
  check(liveSnapshot.audioSwitchDisabled === false, 'microphone routing becomes available');
  await host.waitForFunction(() => parseFloat(document.querySelector('#audio-level-fill').dataset.level || '0') > 0.01, null, { timeout: 6000 });
  check(true, 'phone microphone level meter is moving');
  await shot(host, '04-host-live.png');

  // ---------- OBS clean feed ----------
  console.log('\nOBS clean feed receiver');
  const obsCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const obs = await obsCtx.newPage();
  watch(obs, 'obs');
  await obs.goto(session.receiveUrl, { waitUntil: 'domcontentloaded' });
  await obs.waitForFunction(() => {
    const video = document.querySelector('#view');
    return video && video.videoWidth > 0 && document.body.classList.contains('is-live');
  }, null, { timeout: 20000 });
  check((await obs.evaluate(() => document.body.innerText.trim())) === '', 'clean feed renders video with no UI chrome or text');
  await obs.waitForTimeout(500);
  await shot(obs, '05-obs-feed.png');

  await host.waitForFunction(() => document.querySelectorAll('#outputs-list li').length === 2, null, { timeout: 8000 });
  check((await host.textContent('#outputs-list')).includes('OBS clean feed'), 'dashboard lists the OBS clean feed as a second output');
  check((await host.textContent('#obs-check')) === 'Clean feed connected', 'Calls tab detects the OBS clean feed');
  check((await host.textContent('#outputs-count')) === '2', 'output count shows two streams');

  // ---------- Virtual mic routing ----------
  console.log('\nVirtual microphone routing');
  await host.click('#tab-calls');
  await host.waitForSelector('#panel-calls:not([hidden])');
  check((await host.textContent('#calls-route-label')) === 'Route audio to CABLE Input', 'Calls tab offers one-click CABLE Input routing');
  check((await host.$eval('#calls-route-audio', (button) => button.disabled)) === false, 'routing button is enabled once the phone is live');
  await host.click('#calls-route-audio');
  await host.waitForFunction(() => document.querySelector('#audio-switch')?.getAttribute('aria-checked') === 'true', null, { timeout: 5000 });
  await host.waitForTimeout(800);
  const routed = await host.evaluate(() => ({
    label: document.querySelector('#calls-route-label').textContent,
    status: document.querySelector('#audio-route-status').textContent,
    selected: document.querySelector('#audio-output').options[document.querySelector('#audio-output').selectedIndex]?.textContent,
    sink: document.querySelector('#monitor-audio').dataset.fakeSink,
    meter: parseFloat(document.querySelector('#audio-level-fill').dataset.level || '0'),
  }));
  check(routed.label === 'Stop CABLE Input routing', 'routing button switches to a stop action');
  check(routed.status.includes('Virtual mic live'), 'audio card confirms the virtual mic is live');
  check(routed.selected.includes('CABLE Input') && routed.sink === 'cable-input-id', 'phone audio is sent to CABLE Input');
  check(routed.meter > 0.01, 'audio continues flowing while routing to the virtual mic');
  await shot(host, '06-host-calls-routed.png');

  // ---------- Phone settings sheet ----------
  console.log('\nPhone settings sheet');
  await phone.click('#more-btn');
  await phone.waitForSelector('#sheet:not([hidden])');
  await phone.waitForFunction(() => document.querySelector('#stat-rate')?.textContent !== '—', null, { timeout: 6000 }).catch(() => {});
  const sheetState = await phone.evaluate(() => ({
    conn: document.querySelector('#stat-conn').textContent,
    peers: document.querySelector('#sheet-peers').textContent,
    transport: document.querySelector('#stat-transport-phone').textContent,
    wake: document.querySelector('#stat-wake').textContent,
    qualityChecked: document.querySelector('#quality-options [aria-checked="true"]')?.dataset.quality,
    micOptions: document.querySelectorAll('#mic-select option').length,
  }));
  check(sheetState.conn === 'Live on PC', 'sheet shows connection status');
  check(sheetState.peers === '2 / 2 outputs', 'sheet reports two active stream outputs');
  check(sheetState.transport === 'Direct · LAN', 'sheet reports direct LAN transport');
  check(sheetState.qualityChecked === '720p', 'default quality is 720p');
  check(sheetState.micOptions >= 1, 'microphone selector has options');
  await shot(phone, '07-phone-settings.png');

  await phone.click('#quality-options button[data-quality="1080p"]');
  await phone.waitForFunction(() => document.querySelector('#sheet-quality-value')?.textContent.startsWith('1080p'), null, { timeout: 5000 });
  check((await phone.textContent('#top-quality-chip')) === '1080p', 'quality switch updates the phone to 1080p');
  await phone.waitForTimeout(500);
  await phone.click('#quality-options button[data-quality="720p"]');
  await phone.waitForFunction(() => document.querySelector('#sheet-quality-value')?.textContent.startsWith('720p'), null, { timeout: 5000 });

  const micOptions = await phone.$$eval('#mic-select option', (options) => options.map((option) => ({ value: option.value, text: option.textContent })));
  if (micOptions.length > 1) {
    await phone.selectOption('#mic-select', micOptions[1].value);
    await phone.waitForFunction((expected) => document.querySelector('#sheet-mic-value')?.textContent === expected, micOptions[1].text, { timeout: 6000 });
    check(true, 'microphone input can be switched while live');
    await phone.waitForTimeout(500);
  }
  await phone.click('#sheet-close');
  await phone.waitForFunction(() => document.querySelector('#sheet').hidden, null, { timeout: 3000 });
  check((await phone.evaluate(() => document.querySelector('#live-pill-text').textContent)) === 'Live on PC', 'stream stays live after settings changes');

  // ---------- Remote controls (dashboard → phone) ----------
  console.log('\nRemote controls');
  await host.click('#remote-mute');
  await phone.waitForFunction(() => document.querySelector('#mic-btn').classList.contains('is-off'), null, { timeout: 5000 });
  check((await host.textContent('#remote-mute-label')) === 'Unmute mic', 'muting from the dashboard updates the button');
  check((await phone.getAttribute('#mic-btn', 'aria-pressed')) === 'true', 'phone reflects the muted microphone');
  await host.click('#remote-mute');
  await phone.waitForFunction(() => !document.querySelector('#mic-btn').classList.contains('is-off'), null, { timeout: 5000 });

  await host.click('#remote-pause');
  await host.waitForFunction(() => !document.querySelector('#paused-overlay').hidden, null, { timeout: 5000 });
  await phone.waitForFunction(() => !document.querySelector('#phone-paused').hidden, null, { timeout: 5000 });
  check((await host.textContent('#remote-pause-label')) === 'Resume video', 'pausing from the dashboard shows the paused state');
  await host.waitForTimeout(250);
  await shot(host, '08-host-paused.png');
  await host.click('#resume-video-btn');
  await host.waitForFunction(() => document.querySelector('#paused-overlay').hidden, null, { timeout: 5000 });
  await phone.waitForFunction(() => document.querySelector('#phone-paused').hidden, null, { timeout: 5000 });

  // Phone → dashboard controls
  await phone.click('#mic-btn');
  await host.waitForFunction(() => document.querySelector('#remote-mute-label')?.textContent === 'Unmute mic', null, { timeout: 5000 });
  await phone.click('#mic-btn');
  await host.waitForFunction(() => document.querySelector('#remote-mute-label')?.textContent === 'Mute mic', null, { timeout: 5000 });
  await phone.click('#pause-btn');
  await host.waitForFunction(() => !document.querySelector('#paused-overlay').hidden, null, { timeout: 5000 });
  await phone.click('#pause-btn');
  await host.waitForFunction(() => document.querySelector('#paused-overlay').hidden, null, { timeout: 5000 });
  check(true, 'mute and pause toggles also sync from phone to dashboard');

  // ---------- Recording & snapshot ----------
  console.log('\nRecording and snapshot');
  check((await host.$eval('#record-btn', (button) => button.disabled)) === false, 'Record button is enabled while live');
  await host.click('#record-btn');
  await host.waitForFunction(() => document.querySelector('#record-btn').classList.contains('is-recording'), null, { timeout: 3000 });
  await host.waitForTimeout(2400);
  check(/^\d+:\d{2}$/.test(await host.textContent('#record-label')), 'recording timer ticks on the Record button');
  const recordingDownloadPromise = host.waitForEvent('download', { timeout: 10000 });
  await host.click('#record-btn');
  const recordingDownload = await recordingDownloadPromise;
  const recordingName = recordingDownload.suggestedFilename();
  const recordingPath = path.join(resultsDir, recordingName);
  await recordingDownload.saveAs(recordingPath);
  const recordingSize = fs.statSync(recordingPath).size;
  check(/^lenslink-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.(webm|mp4)$/.test(recordingName), `recording filename is timestamped (${recordingName})`);
  check(recordingSize > 2000, `recording downloads automatically (${recordingSize} bytes)`);
  await host.waitForFunction(() => document.querySelector('#recordings-count').textContent === '1' && !document.querySelector('#recordings-count').hidden, null, { timeout: 3000 });
  check(true, 'recordings counter updates');

  const snapshotDownloadPromise = host.waitForEvent('download', { timeout: 10000 });
  await host.click('#snapshot-btn');
  const snapshotDownload = await snapshotDownloadPromise;
  const snapshotName = snapshotDownload.suggestedFilename();
  const snapshotPath = path.join(resultsDir, snapshotName);
  await snapshotDownload.saveAs(snapshotPath);
  const snapshotSize = fs.statSync(snapshotPath).size;
  check(/^lenslink-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.png$/.test(snapshotName), 'snapshot filename is timestamped');
  check(snapshotSize > 2000, `snapshot downloads as a PNG (${snapshotSize} bytes)`);

  // ---------- Dialogs ----------
  await host.click('#open-recordings');
  await host.waitForSelector('#recordings-dialog[open]');
  check((await host.textContent('#recordings-list')).includes(recordingName), 'Recordings dialog lists the saved recording');
  await host.waitForTimeout(350);
  await shot(host, '09-host-recordings.png');
  await host.keyboard.press('Escape');
  await host.waitForFunction(() => !document.querySelector('#recordings-dialog').open, null, { timeout: 3000 });

  await host.click('#open-help');
  await host.waitForSelector('#help-dialog[open]');
  check((await host.textContent('#help-dialog')).includes('OBS Virtual Camera'), 'Help dialog explains system-wide camera setup');
  await host.waitForTimeout(350);
  await shot(host, '10-host-help.png');
  await host.keyboard.press('Escape');
  await host.waitForFunction(() => !document.querySelector('#help-dialog').open, null, { timeout: 3000 });

  // ---------- Host reload (receiver reconnect) ----------
  console.log('\nReconnect behavior');
  await host.reload({ waitUntil: 'domcontentloaded' });
  await host.waitForFunction(() => document.querySelector('#status-text')?.textContent === 'Live on this PC', null, { timeout: 25000 });
  await host.waitForFunction(() => document.querySelector('#remote-video')?.videoWidth > 0, null, { timeout: 25000 });
  await host.waitForFunction(() => document.querySelectorAll('#outputs-list li').length === 2, null, { timeout: 8000 });
  await host.waitForTimeout(600);
  check((await host.textContent('#outputs-list')).includes('OBS clean feed'), 'reloading the dashboard reconnects while the OBS feed stays alive');
  check((await host.$eval('#remote-video', (video) => video.videoWidth > 0)) === true, 'video resumes after dashboard reload');

  // ---------- Stop and restart from phone ----------
  console.log('\nStop and restart from phone');
  await phone.click('#more-btn');
  await phone.waitForSelector('#sheet:not([hidden])');
  await phone.click('#stop-btn');
  await phone.waitForFunction(() => !document.querySelector('#onboarding').hidden, null, { timeout: 5000 });
  await host.waitForFunction(() => document.querySelector('#status-text')?.textContent === 'Waiting for phone', null, { timeout: 10000 });
  await obs.waitForFunction(() => !document.body.classList.contains('is-live'), null, { timeout: 8000 });
  check((await phone.$eval('#start-btn', (button) => button.disabled)) === false, 'Stop sharing ends the stream and returns to onboarding');
  check(true, 'dashboard and OBS feed return to waiting/black when phone stops');
  await phone.waitForTimeout(300);
  await shot(phone, '11-phone-stopped.png');

  await phone.click('#start-btn');
  await phone.waitForFunction(() => document.querySelector('#live-pill-text')?.textContent === 'Live on PC', null, { timeout: 25000 });
  await host.waitForFunction(() => document.querySelector('#status-text')?.textContent === 'Live on this PC', null, { timeout: 25000 });
  await host.waitForFunction(() => document.querySelector('#remote-video')?.videoWidth > 0, null, { timeout: 25000 });
  await obs.waitForFunction(() => {
    const video = document.querySelector('#view');
    return video && video.videoWidth > 0 && document.body.classList.contains('is-live');
  }, null, { timeout: 25000 });
  check(true, 'Start sharing again reconnects the dashboard and OBS feed');

  // ---------- Responsive screenshots ----------
  console.log('\nResponsive layouts');
  await host.setViewportSize({ width: 820, height: 1100 });
  await host.waitForTimeout(450);
  await shot(host, '12-host-820.png', { fullPage: true });
  await host.setViewportSize({ width: 390, height: 844 });
  await host.waitForTimeout(450);
  await shot(host, '13-host-390.png', { fullPage: true });
  const noOverflow = await host.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  check(noOverflow === true, 'dashboard has no horizontal overflow at 390px width');
  await host.setViewportSize({ width: 1440, height: 1000 });
  await host.waitForTimeout(300);

  // ---------- Stored token & pairing errors ----------
  console.log('\nPairing token edge cases');
  const savedTokenPage = await phoneCtx.newPage();
  await savedTokenPage.goto(`${httpsBase}/phone`, { waitUntil: 'domcontentloaded' });
  await savedTokenPage.waitForFunction(() => !document.querySelector('#start-btn').disabled, null, { timeout: 10000 });
  check((await savedTokenPage.$eval('#onboarding-error', (node) => node.hidden)) === true, '/phone without a query token reuses the saved token');
  await savedTokenPage.close();

  const freshCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, ignoreHTTPSErrors: true });
  const noTokenPage = await freshCtx.newPage();
  await noTokenPage.goto(`${httpsBase}/phone`, { waitUntil: 'domcontentloaded' });
  await noTokenPage.waitForFunction(() => !document.querySelector('#onboarding-error').hidden, null, { timeout: 8000 });
  check((await noTokenPage.textContent('#error-title')) === 'Pairing link needed', 'a fresh browser without a pairing link is told to scan the QR code');
  check((await noTokenPage.$eval('#start-btn', (button) => button.disabled)) === true, 'Start sharing stays disabled without a token');
  await shot(noTokenPage, '14-phone-no-token.png');

  const badTokenPage = await freshCtx.newPage();
  await badTokenPage.goto(`${httpsBase}/phone?t=not-a-real-token-1234567890`, { waitUntil: 'domcontentloaded' });
  await badTokenPage.waitForFunction(() => !document.querySelector('#onboarding-error').hidden, null, { timeout: 8000 });
  check((await badTokenPage.textContent('#error-title')) === 'This pairing link is no longer valid', 'an invalid token shows a clear error');
  await freshCtx.close();

  // ---------- Console health ----------
  console.log('\nConsole health');
  const totalErrors = errors.host.length + errors.phone.length + errors.obs.length;
  check(totalErrors === 0, `no console errors or warnings on host, phone or OBS pages${totalErrors ? `: ${JSON.stringify(errors)}` : ''}`);

  console.log(`\nE2E passed: ${passed} checks. Screenshots and captured files are in ${resultsDir}`);
}

let exitCode = 0;
try {
  await main();
} catch (error) {
  exitCode = 1;
  console.error('\nE2E FAILED:', error);
  console.error('Collected console issues:', JSON.stringify(errors, null, 2));
  if (browser) {
    for (const [index, context] of browser.contexts().entries()) {
      for (const [pageIndex, page] of context.pages().entries()) {
        try {
          await page.screenshot({ path: path.join(resultsDir, `failure-${index}-${pageIndex}.png`), fullPage: true });
        } catch {
          // Best effort.
        }
      }
    }
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  if (app) await app.close().catch(() => {});
  fs.rmSync(tempDir, { recursive: true, force: true });
}
process.exit(exitCode);
