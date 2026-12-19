import { hydrateIcons, icon } from '/assets/icons.js';

hydrateIcons();

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const TOKEN_STORAGE_KEY = 'lenslink.phoneToken';
const QUALITY_PRESETS = {
  '480p': { width: 640, height: 480, label: '480p' },
  '720p': { width: 1280, height: 720, label: '720p' },
  '1080p': { width: 1920, height: 1080, label: '1080p' },
};
const AUDIO_CONSTRAINTS = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  channelCount: { ideal: 1 },
};

const el = {
  app: $('#app'),
  localVideo: $('#local-video'),
  onboarding: $('#onboarding'),
  onboardingError: $('#onboarding-error'),
  errorTitle: $('#error-title'),
  errorMessage: $('#error-message'),
  startBtn: $('#start-btn'),
  startBtnTitle: $('#start-btn-title'),
  startBtnSub: $('#start-btn-sub'),
  liveUi: $('#live-ui'),
  livePill: $('#live-pill'),
  livePillText: $('#live-pill-text'),
  topQualityChip: $('#top-quality-chip'),
  fullscreenPhoneBtn: $('#fullscreen-phone-btn'),
  fullscreenPhoneIcon: $('#fullscreen-phone-icon'),
  moreBtn: $('#more-btn'),
  liveToast: $('#live-toast'),
  micBtn: $('#mic-btn'),
  micBtnIcon: $('#mic-btn-icon'),
  flipBtn: $('#flip-btn'),
  pauseBtn: $('#pause-btn'),
  pauseBtnIcon: $('#pause-btn-icon'),
  cameraName: $('#camera-name'),
  streamSummary: $('#stream-summary'),
  phonePaused: $('#phone-paused'),
  sheetBackdrop: $('#sheet-backdrop'),
  sheet: $('#sheet'),
  sheetClose: $('#sheet-close'),
  sheetCameraValue: $('#sheet-camera-value'),
  cameraSelect: $('#camera-select'),
  sheetQualityValue: $('#sheet-quality-value'),
  qualityOptions: $('#quality-options'),
  extrasSection: $('#extras-section'),
  torchCell: $('#torch-cell'),
  zoomCell: $('#zoom-cell'),
  torchBtn: $('#torch-btn'),
  torchLabel: $('#torch-label'),
  zoomValue: $('#zoom-value'),
  zoomRange: $('#zoom-range'),
  micSelect: $('#mic-select'),
  sheetMicValue: $('#sheet-mic-value'),
  sheetPeers: $('#sheet-peers'),
  statConn: $('#stat-conn'),
  statRate: $('#stat-rate'),
  statRes: $('#stat-res'),
  statRttPhone: $('#stat-rtt-phone'),
  statTransportPhone: $('#stat-transport-phone'),
  statWake: $('#stat-wake'),
  stopBtn: $('#stop-btn'),
  sheetBody: $('.sheet-body'),
};
const qualityButtons = $$('#quality-options button');

// ---------- State ----------
let token = '';
let tokenValid = false;
let startBusy = false;
let sessionActive = false;
let pageUnloading = false;

let ws = null;
let wsEverOpened = false;
let wsReconnectTimer = null;
let wsReconnectDelay = 500;
let receivers = [];
let iceServers = [];

const peers = new Map(); // receiverId -> { pc, pcId, videoSender, audioSender, pending, retryTimer }

let videoTrack = null;
let audioTrack = null;
let videoDevices = [];
let audioDevices = [];
let currentVideoDeviceId = '';
let currentAudioDeviceId = '';
let micMuted = false;
let videoEnabled = true;
let hasAudio = false;

let currentQuality = '720p';
let hasTorch = false;
let currentTorch = false;
let hasZoom = false;
let currentZoom = 1;
let zoomRange = { min: 1, max: 1, step: 0.1 };
let zoomApplyTimer = null;
let cameraFacingGuess = 'unknown';
let actualSettings = { width: 0, height: 0, frameRate: 30 };
let liveSince = 0;

let peersConnected = 0;
let peersTotal = 0;
let phoneStats = { kbps: 0, fps: 0, width: 0, height: 0, rtt: 0, transport: 'unknown' };
let lastPeerStats = new Map();
let statsTimer = null;
let stateBroadcastTimer = null;

let wakeLockSentinel = null;
let liveToastTimer = null;
let lastFocused = null;

// ---------- Small helpers ----------
function setIcon(target, name, size = 20) {
  if (target) target.innerHTML = icon(name, size);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function makeId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatBitrate(kbps) {
  if (!kbps || kbps <= 0) return '—';
  if (kbps >= 1000) return `${(kbps / 1000).toFixed(kbps >= 10_000 ? 0 : 1)} Mbps`;
  return `${Math.round(kbps)} kbps`;
}

function qualityConstraints(quality) {
  const preset = QUALITY_PRESETS[quality] || QUALITY_PRESETS['720p'];
  return {
    width: { ideal: preset.width },
    height: { ideal: preset.height },
    frameRate: { ideal: 30 },
  };
}

// ---------- Onboarding helpers ----------
function showOnboardingError(title, message) {
  el.errorTitle.textContent = title;
  el.errorMessage.textContent = message;
  el.onboardingError.hidden = false;
}

function clearOnboardingError() {
  el.onboardingError.hidden = true;
  el.errorTitle.textContent = '';
  el.errorMessage.textContent = '';
}

function setStartBusy(busy, title = null) {
  startBusy = busy;
  el.startBtn.classList.toggle('is-busy', busy);
  el.startBtn.disabled = busy || !tokenValid;
  el.startBtnTitle.textContent = title || 'Start sharing';
  el.startBtnSub.textContent = busy ? 'Your browser may ask for camera & microphone access' : 'Allow camera & microphone when asked';
}

function setMode(mode) {
  el.app.dataset.mode = mode;
  el.onboarding.hidden = mode !== 'onboarding';
  el.liveUi.hidden = mode !== 'live';
  if (mode !== 'live') {
    el.phonePaused.hidden = true;
    closeSheet();
  }
}

function showLiveNotice(message, duration = 2600) {
  if (!el.liveToast) return;
  if (liveToastTimer) clearTimeout(liveToastTimer);
  el.liveToast.textContent = message;
  el.liveToast.hidden = false;
  liveToastTimer = setTimeout(() => {
    liveToastTimer = null;
    el.liveToast.hidden = true;
  }, duration);
}

function mediaErrorInfo(error) {
  const name = error && error.name;
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return {
      title: 'Camera access was blocked',
      message: "Allow camera and microphone access for this page, then tap Start sharing again. In Chrome, tap the tune/lock icon in the address bar and turn camera & mic on.",
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return {
      title: 'No usable camera found',
      message: "This device doesn't seem to have a camera, or it isn't available right now. Close other camera apps and try again.",
    };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return {
      title: 'The camera is busy',
      message: 'Another app may be using the camera. Close it, then tap Start sharing again.',
    };
  }
  return {
    title: "Couldn't start sharing",
    message: (error && error.message) || 'Your browser refused camera access for an unknown reason. Try reloading the page.',
  };
}

// ---------- Token ----------
function resolveToken() {
  const fromUrl = new URLSearchParams(location.search).get('t');
  if (fromUrl) {
    token = fromUrl;
    try {
      localStorage.setItem(TOKEN_STORAGE_KEY, fromUrl);
    } catch {
      // Storage may be blocked; the URL token still works for this visit.
    }
    return;
  }
  try {
    token = localStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    token = '';
  }
}

async function checkToken() {
  if (!token) {
    tokenValid = false;
    setStartBusy(false);
    showOnboardingError('Pairing link needed', "Scan the QR code on your PC with this phone's camera to open LensLink with a fresh pairing link.");
    return;
  }
  let response;
  try {
    response = await fetch(`/api/phone-check?t=${encodeURIComponent(token)}`, { cache: 'no-store' });
  } catch {
    tokenValid = false;
    setStartBusy(false);
    showOnboardingError("Can't reach your PC", 'Make sure LensLink is running on your PC and both devices are on the same Wi-Fi, then reload this page.');
    return;
  }
  if (!response.ok) {
    tokenValid = false;
    setStartBusy(false);
    showOnboardingError('This pairing link is no longer valid', 'Scan the QR code on your PC again to get a fresh link.');
    return;
  }
  tokenValid = true;
  clearOnboardingError();
  setStartBusy(false);
}

// ---------- Camera / microphone ----------
function guessFacingFromLabel(label, fallback = 'unknown') {
  const value = String(label || '').toLowerCase();
  if (/facing\s*front|\bfront\b|\buser\b|selfie|facetime/.test(value)) return 'front';
  if (/facing\s*back|\bback\b|\brear\b|environment/.test(value)) return 'back';
  if (/external|\busb\b/.test(value)) return 'external';
  return fallback;
}

function guessFacing() {
  cameraFacingGuess = guessFacingFromLabel(videoTrack?.label || '', 'unknown');
}

function cameraDisplayName() {
  switch (cameraFacingGuess) {
    case 'front': return 'Front camera';
    case 'back': return 'Rear camera';
    case 'external': return 'External camera';
    default: return videoTrack?.label || 'Camera';
  }
}

function updateCameraMirror() {
  el.localVideo.classList.toggle('is-mirrored', cameraFacingGuess === 'front');
}

function readVideoSettings() {
  const settings = videoTrack?.getSettings?.() || {};
  actualSettings = {
    width: Number(settings.width) || 0,
    height: Number(settings.height) || 0,
    frameRate: Number(settings.frameRate) || 30,
  };
}

function qualityLabelFromSettings() {
  const shortSide = Math.min(actualSettings.width || 0, actualSettings.height || 0);
  if (shortSide >= 1080) return '1080p';
  if (shortSide >= 720) return '720p';
  if (shortSide >= 480) return '480p';
  return currentQuality;
}

function bindVideoTrackEvents(track) {
  track.onended = () => {
    if (videoTrack !== track || !sessionActive) return;
    stopSharing({ reason: 'camera-lost' });
    showOnboardingError('Camera disconnected', 'Another app may have taken over the camera. Close it, then tap Start sharing again.');
  };
}

function bindAudioTrackEvents(track) {
  track.onended = () => {
    if (audioTrack !== track || !sessionActive) return;
    audioTrack = null;
    hasAudio = false;
    micMuted = false;
    for (const peer of peers.values()) {
      if (peer.audioSender) peer.audioSender.replaceTrack(null).catch(() => {});
    }
    updatePhoneUI();
    sendStateNow();
    showLiveNotice('Microphone disconnected. Pick another input in settings.', 3200);
  };
}

async function refreshDeviceLists() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  let devices = [];
  try {
    devices = await navigator.mediaDevices.enumerateDevices();
  } catch (error) {
    console.warn('Could not enumerate devices:', error);
  }
  videoDevices = devices.filter((device) => device.kind === 'videoinput');
  audioDevices = devices.filter((device) => device.kind === 'audioinput');

  const videoSettings = videoTrack?.getSettings?.() || {};
  const videoMatch =
    videoDevices.find((device) => device.deviceId && device.deviceId === videoSettings.deviceId) ||
    videoDevices.find((device) => device.label && videoTrack && device.label === videoTrack.label) ||
    null;
  if (videoMatch) currentVideoDeviceId = videoMatch.deviceId;
  else if (!currentVideoDeviceId) currentVideoDeviceId = videoSettings.deviceId || videoDevices[0]?.deviceId || '';

  if (audioTrack) {
    const audioSettings = audioTrack.getSettings?.() || {};
    const audioMatch =
      audioDevices.find((device) => device.deviceId && device.deviceId === audioSettings.deviceId) ||
      audioDevices.find((device) => device.label && device.label === audioTrack.label) ||
      null;
    if (audioMatch) currentAudioDeviceId = audioMatch.deviceId;
    else if (!currentAudioDeviceId) currentAudioDeviceId = audioSettings.deviceId || audioDevices[0]?.deviceId || '';
  } else if (!currentAudioDeviceId) {
    currentAudioDeviceId = audioDevices[0]?.deviceId || '';
  }
  renderDeviceSelects();
}

function buildSelectOptions(select, devices, currentId, fallbackLabel) {
  select.replaceChildren();
  const seen = new Set();
  const addOption = (value, text) => {
    if (seen.has(value)) return;
    seen.add(value);
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    select.append(option);
  };

  if (devices.length) {
    devices.forEach((device, index) => {
      addOption(device.deviceId || '', device.label || `${fallbackLabel} ${index + 1}`);
    });
  }
  if (!seen.has(currentId)) {
    const fallbackText = fallbackLabel === 'Camera' ? videoTrack?.label || 'Current camera' : audioTrack?.label || (devices.length ? 'Current microphone' : 'No microphone detected');
    addOption(currentId, fallbackText);
  }
  select.value = currentId;
}

function renderDeviceSelects() {
  buildSelectOptions(el.cameraSelect, videoDevices, currentVideoDeviceId, 'Camera');
  el.cameraSelect.disabled = videoDevices.length < 2;

  buildSelectOptions(el.micSelect, audioDevices, currentAudioDeviceId, 'Microphone');
  el.micSelect.disabled = audioDevices.length === 0 && !audioTrack;
  updatePhoneUI();
}

function inspectVideoCapabilities() {
  hasTorch = false;
  hasZoom = false;
  currentTorch = false;
  currentZoom = 1;
  zoomRange = { min: 1, max: 1, step: 0.1 };
  if (videoTrack?.getCapabilities) {
    let caps = {};
    try {
      caps = videoTrack.getCapabilities() || {};
    } catch {
      caps = {};
    }
    if (caps.torch === true) hasTorch = true;
    const zoom = caps.zoom;
    if (zoom && Number.isFinite(zoom.min) && Number.isFinite(zoom.max) && zoom.max > zoom.min) {
      hasZoom = true;
      zoomRange = { min: zoom.min, max: zoom.max, step: zoom.step > 0 ? zoom.step : 0.1 };
      const settings = videoTrack.getSettings?.() || {};
      currentZoom = clamp(Number.isFinite(settings.zoom) ? settings.zoom : zoom.min, zoom.min, zoom.max);
    }
  }
  updateExtrasUI();
}

function updateExtrasUI() {
  const any = hasTorch || hasZoom;
  el.extrasSection.hidden = !any;
  el.torchCell.hidden = !hasTorch;
  el.zoomCell.hidden = !hasZoom;
  el.extrasSection.classList.toggle('is-single', hasTorch !== hasZoom);
  el.torchBtn.setAttribute('aria-pressed', String(currentTorch));
  el.torchLabel.textContent = currentTorch ? 'Light on' : 'Light off';
  el.zoomRange.min = String(zoomRange.min);
  el.zoomRange.max = String(zoomRange.max);
  el.zoomRange.step = String(zoomRange.step);
  el.zoomRange.value = String(currentZoom);
  el.zoomValue.textContent = `${currentZoom.toFixed(1)}×`;
}

async function switchCameraByDeviceId(deviceId) {
  if (!sessionActive || !videoTrack) return;
  if (!deviceId || deviceId === currentVideoDeviceId) {
    renderDeviceSelects();
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: { exact: deviceId }, ...qualityConstraints(currentQuality) },
      audio: false,
    });
  } catch (error) {
    console.warn('Could not switch camera:', error);
    showLiveNotice('Could not switch camera. It may be in use by another app.');
    renderDeviceSelects();
    return;
  }
  const newTrack = stream.getVideoTracks()[0];
  if (!newTrack) {
    stream.getTracks().forEach((track) => track.stop());
    renderDeviceSelects();
    return;
  }
  if (!sessionActive) {
    newTrack.stop();
    return;
  }

  const oldTrack = videoTrack;
  if (oldTrack) {
    oldTrack.onended = null;
  }
  newTrack.enabled = videoEnabled;
  bindVideoTrackEvents(newTrack);
  videoTrack = newTrack;
  currentVideoDeviceId = deviceId;
  currentTorch = false;
  currentZoom = 1;

  el.localVideo.srcObject = new MediaStream([newTrack]);
  el.localVideo.play().catch(() => {});
  guessFacing();
  updateCameraMirror();
  inspectVideoCapabilities();
  readVideoSettings();

  let needsRecreate = false;
  for (const peer of peers.values()) {
    if (peer.videoSender) {
      try {
        await peer.videoSender.replaceTrack(newTrack);
      } catch (error) {
        console.warn('replaceTrack failed:', error);
        peer.needsRecreate = true;
        needsRecreate = true;
      }
    } else {
      peer.needsRecreate = true;
      needsRecreate = true;
    }
  }
  if (oldTrack) oldTrack.stop();
  if (needsRecreate) recreateAllPeers();
  updatePhoneUI();
  sendStateNow();
}

async function switchToNextCamera() {
  if (!sessionActive) return;
  if (videoDevices.length < 2) {
    showLiveNotice('Only one camera is available on this device.');
    return;
  }
  const index = videoDevices.findIndex((device) => device.deviceId === currentVideoDeviceId);
  let nextIndex = index >= 0 ? (index + 1) % videoDevices.length : 0;
  let next = videoDevices[nextIndex];
  if (next.deviceId === currentVideoDeviceId) {
    nextIndex = (nextIndex + 1) % videoDevices.length;
    next = videoDevices[nextIndex];
  }
  await switchCameraByDeviceId(next.deviceId);
}

async function switchMicrophoneByDeviceId(deviceId) {
  if (!sessionActive) return;
  if (!deviceId || (deviceId === currentAudioDeviceId && audioTrack)) {
    renderDeviceSelects();
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: { exact: deviceId }, ...AUDIO_CONSTRAINTS },
      video: false,
    });
  } catch (error) {
    console.warn('Could not switch microphone:', error);
    showLiveNotice('Could not switch microphone. Check microphone permission.');
    renderDeviceSelects();
    return;
  }
  const newTrack = stream.getAudioTracks()[0];
  if (!newTrack) {
    renderDeviceSelects();
    return;
  }
  if (!sessionActive) {
    newTrack.stop();
    return;
  }

  const oldTrack = audioTrack;
  const hadAudioSender = [...peers.values()].every((peer) => Boolean(peer.audioSender));
  if (oldTrack) oldTrack.onended = null;
  newTrack.enabled = !micMuted;
  bindAudioTrackEvents(newTrack);
  audioTrack = newTrack;
  hasAudio = true;
  currentAudioDeviceId = deviceId;

  for (const peer of peers.values()) {
    if (peer.audioSender) {
      try {
        await peer.audioSender.replaceTrack(newTrack);
      } catch (error) {
        console.warn('Could not replace audio track:', error);
      }
    }
  }
  if (oldTrack) oldTrack.stop();
  if (!hadAudioSender && peers.size > 0) recreateAllPeers();
  updatePhoneUI();
  sendStateNow();
  showLiveNotice('Microphone switched.', 1500);
}

async function setMicMuted(value) {
  if (!audioTrack) return;
  micMuted = Boolean(value);
  audioTrack.enabled = !micMuted;
  updatePhoneUI();
  sendStateNow();
}

async function setVideoEnabled(value) {
  videoEnabled = Boolean(value);
  if (videoTrack) videoTrack.enabled = videoEnabled;
  updatePhoneUI();
  sendStateNow();
}

async function setQuality(quality) {
  if (!QUALITY_PRESETS[quality] || quality === currentQuality) {
    updateQualityUI();
    return;
  }
  const previous = currentQuality;
  currentQuality = quality;
  updateQualityUI();
  if (videoTrack) {
    try {
      await videoTrack.applyConstraints(qualityConstraints(quality));
    } catch (error) {
      console.warn('Could not change quality:', error);
      if (currentQuality === quality) currentQuality = previous;
      updateQualityUI();
      updatePhoneUI();
      showLiveNotice('This camera could not switch to that quality.');
      return;
    }
  }
  readVideoSettings();
  updatePhoneUI();
  sendStateNow();
}

function updateQualityUI() {
  for (const button of qualityButtons) {
    const checked = button.dataset.quality === currentQuality;
    button.setAttribute('aria-checked', String(checked));
    button.tabIndex = checked ? 0 : -1;
  }
  el.sheetQualityValue.textContent = `${currentQuality} · 30 fps`;
}

async function toggleTorch() {
  if (!hasTorch || !videoTrack) return;
  const next = !currentTorch;
  try {
    await videoTrack.applyConstraints({ advanced: [{ torch: next }] });
    currentTorch = next;
  } catch (error) {
    console.warn('Could not toggle torch:', error);
    showLiveNotice('Could not toggle the fill light on this camera.');
  }
  updateExtrasUI();
  sendStateNow();
}

function applyZoom() {
  zoomApplyTimer = null;
  if (!hasZoom || !videoTrack) return;
  const zoom = clamp(currentZoom, zoomRange.min, zoomRange.max);
  videoTrack.applyConstraints({ advanced: [{ zoom }] }).catch((error) => {
    console.warn('Could not apply zoom:', error);
    showLiveNotice('Zoom is not available right now.');
  });
  sendStateNow();
}

// ---------- Wake lock ----------
async function requestWakeLock() {
  if (!sessionActive || pageUnloading) return;
  if (!('wakeLock' in navigator)) {
    updatePhoneUI();
    return;
  }
  if (wakeLockSentinel) return;
  try {
    wakeLockSentinel = await navigator.wakeLock.request('screen');
    wakeLockSentinel.addEventListener('release', () => {
      wakeLockSentinel = null;
      if (sessionActive) {
        updatePhoneUI();
        scheduleStateBroadcast();
      }
    });
    updatePhoneUI();
    scheduleStateBroadcast();
  } catch (error) {
    wakeLockSentinel = null;
    updatePhoneUI();
  }
}

async function releaseWakeLock() {
  const sentinel = wakeLockSentinel;
  wakeLockSentinel = null;
  if (sentinel) {
    try {
      await sentinel.release();
    } catch {
      // Already released.
    }
  }
}

// ---------- Peer connections ----------
function sendSignalTo(receiverId, data) {
  return sendWsMessage({ type: 'signal', to: receiverId, data });
}

function closePeerFor(receiverId) {
  const peer = peers.get(receiverId);
  if (!peer) return;
  peers.delete(receiverId);
  if (peer.retryTimer) {
    clearTimeout(peer.retryTimer);
    peer.retryTimer = null;
  }
  peer.pc.onicecandidate = null;
  peer.pc.onconnectionstatechange = null;
  peer.pc.oniceconnectionstatechange = null;
  try {
    peer.pc.close();
  } catch {
    // Already closed.
  }
  lastPeerStats.delete(peer.pcId);
}

function closeAllPeers() {
  for (const id of [...peers.keys()]) closePeerFor(id);
  peersConnected = 0;
  peersTotal = 0;
  lastPeerStats.clear();
}

function schedulePeerRetry(receiverId, peer, delay) {
  if (peer.retryTimer) return;
  peer.retryTimer = setTimeout(() => {
    peer.retryTimer = null;
    if (peers.get(receiverId) !== peer || !sessionActive) return;
    if (!receivers.some((receiver) => receiver.id === receiverId)) return;
    if (peer.pc.connectionState === 'connected') return;
    createPeerFor(receiverId).catch((error) => console.warn('Peer retry failed:', error));
  }, delay);
}

function handlePeerStateChange(receiverId, peer) {
  const state = peer.pc.connectionState;
  if (state === 'connected') {
    if (peer.retryTimer) {
      clearTimeout(peer.retryTimer);
      peer.retryTimer = null;
    }
  } else if (state === 'failed' || peer.pc.iceConnectionState === 'failed') {
    schedulePeerRetry(receiverId, peer, 700);
  } else if (state === 'disconnected') {
    schedulePeerRetry(receiverId, peer, 3500);
  }
  updatePeerAggregate();
}

async function createPeerFor(receiverId) {
  if (!sessionActive || !videoTrack) return;
  if (peers.has(receiverId)) closePeerFor(receiverId);
  if (!receivers.some((receiver) => receiver.id === receiverId)) {
    updatePeerAggregate();
    return;
  }

  const pc = new RTCPeerConnection({ iceServers, bundlePolicy: 'max-bundle' });
  const peer = {
    pc,
    pcId: makeId(),
    videoSender: null,
    audioSender: null,
    pending: [],
    retryTimer: null,
    needsRecreate: false,
  };
  peers.set(receiverId, peer);

  try {
    const outgoing = new MediaStream([videoTrack, ...(audioTrack ? [audioTrack] : [])]);
    peer.videoSender = pc.addTrack(videoTrack, outgoing);
    if (audioTrack) peer.audioSender = pc.addTrack(audioTrack, outgoing);
  } catch (error) {
    console.warn('Could not attach tracks:', error);
  }

  pc.onicecandidate = (event) => {
    if (peers.get(receiverId) !== peer) return;
    sendSignalTo(receiverId, {
      kind: 'candidate',
      pcId: peer.pcId,
      candidate: event.candidate
        ? {
            candidate: event.candidate.candidate,
            sdpMid: event.candidate.sdpMid,
            sdpMLineIndex: event.candidate.sdpMLineIndex,
            usernameFragment: event.candidate.usernameFragment,
          }
        : null,
    });
  };
  pc.onconnectionstatechange = () => {
    if (peers.get(receiverId) !== peer) return;
    handlePeerStateChange(receiverId, peer);
  };
  pc.oniceconnectionstatechange = () => {
    if (peers.get(receiverId) !== peer) return;
    if (pc.iceConnectionState === 'failed') schedulePeerRetry(receiverId, peer, 700);
  };

  updatePeerAggregate();

  try {
    const offer = await pc.createOffer();
    if (peers.get(receiverId) !== peer) return;
    await pc.setLocalDescription(offer);
    if (peers.get(receiverId) !== peer) return;
    sendSignalTo(receiverId, { kind: 'offer', sdp: pc.localDescription.sdp, pcId: peer.pcId });
  } catch (error) {
    console.warn('Could not create offer:', error);
    if (peers.get(receiverId) === peer) schedulePeerRetry(receiverId, peer, 1200);
  }
}

async function handlePeerSignal(from, data) {
  const peer = peers.get(from);
  if (!peer || !data || typeof data !== 'object' || data.pcId !== peer.pcId) return;
  try {
    if (data.kind === 'answer') {
      if (typeof data.sdp !== 'string' || peer.pc.signalingState !== 'have-local-offer') return;
      await peer.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
      const queued = peer.pending;
      peer.pending = [];
      for (const candidate of queued) {
        try {
          await peer.pc.addIceCandidate(candidate);
        } catch (error) {
          console.warn('Could not add queued candidate:', error);
        }
      }
    } else if (data.kind === 'candidate') {
      const candidate = data.candidate || null;
      if (!peer.pc.remoteDescription) peer.pending.push(candidate);
      else await peer.pc.addIceCandidate(candidate);
    }
  } catch (error) {
    console.warn('Peer signal error:', error);
  }
}

function updatePeerAggregate() {
  let connected = 0;
  for (const peer of peers.values()) {
    if (peer.pc.connectionState === 'connected') connected += 1;
  }
  peersConnected = connected;
  peersTotal = peers.size;
  if (sessionActive) {
    updatePhoneUI();
    scheduleStateBroadcast();
  }
}

function applyReceivers(list) {
  const valid = Array.isArray(list)
    ? list
        .filter((item) => item && typeof item.id === 'string')
        .map((item) => ({ id: item.id, kind: item.kind === 'obs' ? 'obs' : 'host' }))
    : [];
  receivers = valid;
  const wanted = new Set(receivers.map((receiver) => receiver.id));
  for (const id of [...peers.keys()]) {
    if (!wanted.has(id)) closePeerFor(id);
  }
  updatePeerAggregate();
  for (const receiver of receivers) {
    createPeerFor(receiver.id).catch((error) => console.warn('Could not create peer:', error));
  }
}

function recreateAllPeers() {
  if (!sessionActive) return;
  for (const id of [...peers.keys()]) closePeerFor(id);
  updatePeerAggregate();
  for (const receiver of receivers) {
    createPeerFor(receiver.id).catch((error) => console.warn('Could not recreate peer:', error));
  }
}

// ---------- Phone state ----------
function detectDeviceName() {
  const ua = navigator.userAgent || '';
  let name = '';
  const match = /Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/|\)|;)/i.exec(ua);
  if (match) name = match[1].trim();
  if (!name || /^(k|wv|mobile|phone)$/i.test(name)) {
    name = /Android/i.test(ua) ? 'Android phone' : '';
  }
  if (!name) {
    if (/iPhone/i.test(ua)) name = 'iPhone';
    else if (/iPad/i.test(ua)) name = 'iPad';
    else if (/Macintosh/i.test(ua)) name = 'Mac';
    else if (/Windows/i.test(ua)) name = 'Windows PC';
    else name = 'Phone';
  }
  return name.slice(0, 36);
}

function detectPlatform() {
  const ua = navigator.userAgent || '';
  if (navigator.userAgentData?.platform) return String(navigator.userAgentData.platform).slice(0, 40);
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/Android/i.test(ua)) return 'Android';
  if (/Mac/i.test(ua)) return 'macOS';
  if (/Windows/i.test(ua)) return 'Windows';
  return String(navigator.platform || '').slice(0, 40);
}

function detectBrowser() {
  const ua = navigator.userAgent || '';
  let match;
  if ((match = /EdgA?\/(\d+)/.exec(ua))) return `Edge ${match[1]}`;
  if ((match = /OPR\/(\d+)/.exec(ua))) return `Opera ${match[1]}`;
  if ((match = /Firefox\/(\d+)/.exec(ua))) return `Firefox ${match[1]}`;
  if ((match = /CriOS\/(\d+)/.exec(ua))) return `Chrome ${match[1]}`;
  if ((match = /Chrome\/(\d+)/.exec(ua))) return `Chrome ${match[1]}`;
  if ((match = /Version\/(\d+(?:\.\d+)?)/.exec(ua)) && /Safari/.test(ua)) return `Safari ${match[1].split('.')[0]}`;
  return 'Browser';
}

function sendHello() {
  sendWsMessage({
    type: 'phone-hello',
    info: { name: detectDeviceName(), platform: detectPlatform(), browser: detectBrowser() },
  });
}

function buildState() {
  return {
    streaming: sessionActive,
    cameraLabel: videoTrack?.label || '',
    cameraFacing: cameraFacingGuess,
    micLabel: audioTrack?.label || '',
    micMuted: Boolean(audioTrack && micMuted),
    videoEnabled,
    quality: currentQuality,
    torch: currentTorch,
    hasTorch,
    hasZoom,
    zoom: hasZoom ? Math.round(currentZoom * 100) / 100 : null,
    hasAudio: Boolean(audioTrack),
    peersConnected,
    peersTotal,
    bitrateKbps: Math.round(phoneStats.kbps || 0),
    fps: phoneStats.fps || Math.round(actualSettings.frameRate || 30) || 0,
    width: phoneStats.width || actualSettings.width || 0,
    height: phoneStats.height || actualSettings.height || 0,
    rttMs: Math.round(phoneStats.rtt || 0),
    transport: phoneStats.transport || 'unknown',
    since: liveSince,
    wakeLock: Boolean(wakeLockSentinel),
  };
}

function sendStateNow() {
  if (stateBroadcastTimer) {
    clearTimeout(stateBroadcastTimer);
    stateBroadcastTimer = null;
  }
  if (!sessionActive) return;
  const state = buildState();
  sendWsMessage({ type: 'phone-state', state });
  updateSheetStatsUI();
}

function scheduleStateBroadcast() {
  if (!sessionActive || stateBroadcastTimer) return;
  stateBroadcastTimer = setTimeout(() => {
    stateBroadcastTimer = null;
    if (!sessionActive) return;
    sendWsMessage({ type: 'phone-state', state: buildState() });
    updateSheetStatsUI();
  }, 120);
}

// ---------- WebSocket ----------
function sendWsMessage(message) {
  if (!ws || ws.readyState !== 1) return false;
  try {
    ws.send(JSON.stringify(message));
    return true;
  } catch {
    return false;
  }
}

function scheduleWsReconnect() {
  if (!sessionActive || pageUnloading || wsReconnectTimer) return;
  const delay = wsReconnectDelay;
  wsReconnectDelay = Math.min(4000, Math.round(wsReconnectDelay * 1.6));
  wsReconnectTimer = setTimeout(() => {
    wsReconnectTimer = null;
    if (sessionActive && !pageUnloading) connectPhoneSocket();
  }, delay);
}

function connectPhoneSocket() {
  if (!sessionActive || pageUnloading) return;
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let socket;
  try {
    socket = new WebSocket(`${protocol}//${location.host}/ws?role=phone&token=${encodeURIComponent(token)}`);
  } catch {
    scheduleWsReconnect();
    return;
  }
  ws = socket;

  socket.onopen = () => {
    if (ws !== socket) return;
    wsEverOpened = true;
    wsReconnectDelay = 500;
    if (wsReconnectTimer) {
      clearTimeout(wsReconnectTimer);
      wsReconnectTimer = null;
    }
    sendHello();
    sendStateNow();
    updatePhoneUI();
  };

  socket.onmessage = (event) => {
    if (ws !== socket) return;
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message && typeof message.type === 'string') handleWsMessage(message);
  };

  socket.onclose = (event) => {
    if (ws !== socket) return;
    ws = null;
    if (!sessionActive || pageUnloading) return;
    const wasEverOpened = wsEverOpened;
    closeAllPeers();
    if (event.code === 4001) {
      stopSharing({ reason: 'replaced' });
      showOnboardingError('Another phone took over', 'A different phone connected to your PC. Tap Start sharing to take this session back.');
      return;
    }
    if (!wasEverOpened) {
      stopSharing({ reason: 'unauthorized' });
      showOnboardingError("Couldn't pair with your PC", 'The pairing link was not accepted. Scan the fresh QR code on your PC and try again.');
      return;
    }
    updatePhoneUI();
    scheduleWsReconnect();
  };

  socket.onerror = () => {};
}

async function handleControl(message) {
  if (!sessionActive) return;
  switch (message.action) {
    case 'flip-camera':
      await switchToNextCamera();
      break;
    case 'set-mic-muted':
      if (audioTrack) await setMicMuted(typeof message.value === 'boolean' ? message.value : !micMuted);
      break;
    case 'set-video-enabled':
      await setVideoEnabled(typeof message.value === 'boolean' ? message.value : !videoEnabled);
      break;
    case 'set-quality':
      await setQuality(message.value);
      break;
    case 'restart-stream':
      recreateAllPeers();
      showLiveNotice('Restarted the stream for your PC.', 1500);
      break;
    default:
      break;
  }
}

function handleWsMessage(message) {
  switch (message.type) {
    case 'welcome': {
      iceServers = Array.isArray(message.iceServers) ? message.iceServers : [];
      applyReceivers(message.receivers);
      break;
    }
    case 'receiver-joined': {
      const receiver = message.receiver;
      if (!receiver || typeof receiver.id !== 'string') return;
      if (!receivers.some((item) => item.id === receiver.id)) {
        receivers.push({ id: receiver.id, kind: receiver.kind === 'obs' ? 'obs' : 'host' });
      }
      createPeerFor(receiver.id).catch((error) => console.warn('Could not create peer:', error));
      break;
    }
    case 'receiver-left': {
      if (typeof message.receiverId !== 'string') return;
      receivers = receivers.filter((receiver) => receiver.id !== message.receiverId);
      closePeerFor(message.receiverId);
      updatePeerAggregate();
      break;
    }
    case 'signal': {
      if (typeof message.from === 'string') handlePeerSignal(message.from, message.data);
      break;
    }
    case 'control': {
      handleControl(message).catch((error) => console.warn('Control failed:', error));
      break;
    }
    default:
      break;
  }
}

// ---------- Stats ----------
async function pollPhoneStats() {
  if (!sessionActive) return;
  const now = performance.now();
  let totalKbps = 0;
  let fps = 0;
  let width = 0;
  let height = 0;
  let rtt = 0;
  let transport = 'unknown';
  let anyConnected = false;
  const activePcIds = new Set();

  for (const [id, peer] of [...peers.entries()]) {
    if (peers.get(id) !== peer || peer.pc.connectionState !== 'connected') {
      lastPeerStats.delete(peer.pcId);
      continue;
    }
    activePcIds.add(peer.pcId);
    anyConnected = true;
    let report;
    try {
      report = await peer.pc.getStats();
    } catch {
      continue;
    }
    if (peers.get(id) !== peer) continue;

    let outVideo = null;
    let selectedPairId = null;
    report.forEach((stat) => {
      if (stat.type === 'outbound-rtp' && (stat.kind === 'video' || stat.mediaType === 'video')) outVideo = stat;
      if (stat.type === 'transport' && stat.selectedCandidatePairId) selectedPairId = stat.selectedCandidatePairId;
    });
    let pair = selectedPairId ? report.get(selectedPairId) : null;
    if (!pair) {
      report.forEach((stat) => {
        if (stat.type === 'candidate-pair' && stat.state === 'succeeded' && (stat.selected || stat.nominated) && (!pair || stat.selected)) pair = stat;
      });
    }

    if (outVideo) {
      const bytes = Number(outVideo.bytesSent) || 0;
      const previous = lastPeerStats.get(peer.pcId);
      if (previous && bytes >= previous.bytes) {
        totalKbps += ((bytes - previous.bytes) * 8) / Math.max(1, now - previous.ts);
      }
      lastPeerStats.set(peer.pcId, { bytes, ts: now });
      if (!fps && Number.isFinite(outVideo.framesPerSecond) && outVideo.framesPerSecond > 0) fps = Number(outVideo.framesPerSecond);
      if (!width && outVideo.frameWidth) {
        width = outVideo.frameWidth;
        height = outVideo.frameHeight || 0;
      }
    }
    if (pair) {
      if (!rtt && typeof pair.currentRoundTripTime === 'number') rtt = Math.round(pair.currentRoundTripTime * 1000);
      const local = pair.localCandidateId ? report.get(pair.localCandidateId) : null;
      const remote = pair.remoteCandidateId ? report.get(pair.remoteCandidateId) : null;
      if (local?.candidateType === 'relay' || remote?.candidateType === 'relay') transport = 'relay';
      else if (transport !== 'relay') transport = 'direct';
    }
  }

  for (const key of [...lastPeerStats.keys()]) {
    if (!activePcIds.has(key)) lastPeerStats.delete(key);
  }

  if (!anyConnected) {
    phoneStats = { kbps: 0, fps: 0, width: 0, height: 0, rtt: 0, transport: 'unknown' };
  } else {
    if (!width) {
      width = actualSettings.width;
      height = actualSettings.height;
    }
    if (!fps) fps = Math.round(actualSettings.frameRate || 30);
    if (transport === 'unknown') transport = 'direct';
    phoneStats = { kbps: Math.round(totalKbps), fps: Math.round(fps), width, height, rtt, transport };
  }

  updateSheetStatsUI();
  scheduleStateBroadcast();
}

function startStats() {
  if (statsTimer) clearInterval(statsTimer);
  statsTimer = setInterval(pollPhoneStats, 1000);
  pollPhoneStats();
}

function stopStats() {
  if (statsTimer) {
    clearInterval(statsTimer);
    statsTimer = null;
  }
}

// ---------- UI ----------
function bridgeState() {
  if (!sessionActive) return { state: 'waiting', text: 'Waiting for PC' };
  if (!ws || ws.readyState !== 1) return { state: 'connecting', text: 'Reconnecting…' };
  if (peersConnected > 0) return { state: 'live', text: 'Live on PC' };
  if (peersTotal > 0) return { state: 'connecting', text: 'Connecting to PC…' };
  return { state: 'waiting', text: 'Waiting for PC' };
}

function updateBridgeUI() {
  const bridge = bridgeState();
  el.livePill.dataset.state = bridge.state;
  el.livePillText.textContent = bridge.text;
}

function updateSheetStatsUI() {
  const bridge = bridgeState();
  el.sheetPeers.textContent = `${peersConnected} / ${peersTotal} outputs`;
  el.statConn.textContent = sessionActive ? bridge.text : '—';
  el.statRate.textContent = sessionActive ? formatBitrate(phoneStats.kbps) : '—';
  const width = phoneStats.width || actualSettings.width;
  const height = phoneStats.height || actualSettings.height;
  el.statRes.textContent = sessionActive && width && height ? `${width} × ${height}` : '—';
  el.statRttPhone.textContent = sessionActive && phoneStats.rtt ? `${phoneStats.rtt} ms` : '—';
  el.statTransportPhone.textContent = sessionActive && phoneStats.transport === 'relay' ? 'Relay' : sessionActive && phoneStats.transport === 'direct' ? 'Direct · LAN' : '—';
  el.statWake.textContent = wakeLockSentinel ? 'Screen awake' : 'Not active';
}

function updatePhoneUI() {
  updateBridgeUI();
  updateQualityUI();
  updateExtrasUI();
  updateSheetStatsUI();

  const micOn = Boolean(audioTrack);
  const micIsMuted = micOn && micMuted;
  el.micBtn.disabled = !micOn;
  el.micBtn.classList.toggle('is-off', micIsMuted);
  el.micBtn.setAttribute('aria-pressed', String(micIsMuted));
  el.micBtn.setAttribute('aria-label', micOn ? (micIsMuted ? 'Unmute microphone' : 'Mute microphone') : 'No microphone available');
  el.micBtn.title = micOn ? (micIsMuted ? 'Unmute microphone' : 'Mute microphone') : 'No microphone available';
  setIcon(el.micBtnIcon, micIsMuted ? 'micOff' : 'mic', 23);

  el.flipBtn.disabled = videoDevices.length < 2;
  el.flipBtn.title = videoDevices.length < 2 ? 'Only one camera available' : 'Switch camera';

  const paused = Boolean(sessionActive && !videoEnabled);
  el.pauseBtn.setAttribute('aria-pressed', String(paused));
  el.pauseBtn.setAttribute('aria-label', paused ? 'Resume camera' : 'Pause camera');
  el.pauseBtn.title = paused ? 'Resume camera' : 'Pause camera';
  setIcon(el.pauseBtnIcon, paused ? 'videoOff' : 'video', 23);

  el.phonePaused.hidden = !(sessionActive && !videoEnabled);
  el.cameraName.textContent = cameraDisplayName();
  const qualityLabel = qualityLabelFromSettings();
  el.topQualityChip.textContent = qualityLabel;
  el.streamSummary.textContent = `${qualityLabel} · ${Math.max(1, Math.round(actualSettings.frameRate || 30))} fps`;
  el.sheetCameraValue.textContent = videoTrack?.label || cameraDisplayName();
  el.sheetMicValue.textContent = audioTrack ? audioTrack.label || 'Microphone' : 'No microphone';
  el.statConn.textContent = sessionActive ? bridgeState().text : '—';
}

// ---------- Start / stop ----------
async function startSharing() {
  if (startBusy || sessionActive) return;
  if (!tokenValid) {
    showOnboardingError('Pairing link needed', "Scan the QR code on your PC with this phone's camera, then try again.");
    return;
  }
  clearOnboardingError();
  setStartBusy(true, 'Starting camera…');

  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    setStartBusy(false);
    showOnboardingError('HTTPS is required', 'Camera access needs a secure connection. Open the HTTPS pairing link shown on your PC.');
    return;
  }

  let media = null;
  let audioFallback = false;
  const initialVideo = { facingMode: { ideal: 'user' }, ...qualityConstraints(currentQuality) };
  try {
    media = await navigator.mediaDevices.getUserMedia({ video: initialVideo, audio: AUDIO_CONSTRAINTS });
  } catch (firstError) {
    console.warn('Camera + mic request failed, trying video only:', firstError);
    try {
      media = await navigator.mediaDevices.getUserMedia({ video: initialVideo, audio: false });
      audioFallback = true;
    } catch (secondError) {
      console.warn('Camera request failed:', firstError, secondError);
      setStartBusy(false);
      const info = mediaErrorInfo(secondError);
      showOnboardingError(info.title, info.message);
      return;
    }
  }

  const pickedVideo = media.getVideoTracks()[0] || null;
  if (!pickedVideo) {
    for (const track of media.getTracks()) track.stop();
    setStartBusy(false);
    showOnboardingError('No usable camera found', 'This device did not provide a video track. Close other camera apps and try again.');
    return;
  }
  const pickedAudio = media.getAudioTracks()[0] || null;
  for (const extra of media.getAudioTracks().slice(1)) extra.stop();

  videoTrack = pickedVideo;
  audioTrack = pickedAudio;
  hasAudio = Boolean(audioTrack);
  micMuted = false;
  videoEnabled = true;
  currentTorch = false;
  currentZoom = 1;
  cameraFacingGuess = 'unknown';
  hasTorch = false;
  hasZoom = false;
  videoTrack.enabled = true;
  if (audioTrack) audioTrack.enabled = true;

  bindVideoTrackEvents(videoTrack);
  if (audioTrack) bindAudioTrackEvents(audioTrack);

  el.localVideo.srcObject = new MediaStream([videoTrack]);
  el.localVideo.muted = true;
  el.localVideo.play().catch(() => {});

  // Reset transport state for a fresh session.
  receivers = [];
  iceServers = [];
  closeAllPeers();
  phoneStats = { kbps: 0, fps: 0, width: 0, height: 0, rtt: 0, transport: 'unknown' };
  lastPeerStats = new Map();
  wsEverOpened = false;
  wsReconnectDelay = 500;
  liveSince = Date.now();
  sessionActive = true;
  pageUnloading = false;

  setMode('live');
  setStartBusy(false);

  try {
    await refreshDeviceLists();
  } catch (error) {
    console.warn('Device refresh failed:', error);
  }
  guessFacing();
  updateCameraMirror();
  inspectVideoCapabilities();
  readVideoSettings();
  updatePhoneUI();

  requestWakeLock();
  startStats();
  connectPhoneSocket();

  if (audioFallback || !audioTrack) {
    showLiveNotice('Microphone unavailable — streaming video only.', 3600);
  }
}

function resetCameraState() {
  if (videoTrack) {
    videoTrack.onended = null;
  }
  if (audioTrack) {
    audioTrack.onended = null;
  }
  for (const track of [videoTrack, audioTrack]) {
    if (!track) continue;
    try {
      track.stop();
    } catch {
      // Already stopped.
    }
  }
  videoTrack = null;
  audioTrack = null;
  hasAudio = false;
  micMuted = false;
  videoEnabled = true;
  currentTorch = false;
  currentZoom = 1;
  hasTorch = false;
  hasZoom = false;
  zoomRange = { min: 1, max: 1, step: 0.1 };
  cameraFacingGuess = 'unknown';
  currentVideoDeviceId = '';
  currentAudioDeviceId = '';
  actualSettings = { width: 0, height: 0, frameRate: 30 };
  liveSince = 0;
  phoneStats = { kbps: 0, fps: 0, width: 0, height: 0, rtt: 0, transport: 'unknown' };
  lastPeerStats = new Map();
  el.localVideo.pause?.();
  el.localVideo.srcObject = null;
  el.localVideo.classList.remove('is-mirrored');
}

function stopSharing({ reason = '' } = {}) {
  if (!sessionActive && !videoTrack && !audioTrack) return;
  sessionActive = false;

  if (wsReconnectTimer) {
    clearTimeout(wsReconnectTimer);
    wsReconnectTimer = null;
  }
  wsReconnectDelay = 500;
  if (ws) {
    const socket = ws;
    ws = null;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    try {
      socket.close(1000, 'Stopped sharing');
    } catch {
      // Already closed.
    }
  }
  wsEverOpened = false;

  closeSheet();
  closeAllPeers();
  receivers = [];
  iceServers = [];
  stopStats();
  if (stateBroadcastTimer) {
    clearTimeout(stateBroadcastTimer);
    stateBroadcastTimer = null;
  }
  if (zoomApplyTimer) {
    clearTimeout(zoomApplyTimer);
    zoomApplyTimer = null;
  }
  if (liveToastTimer) {
    clearTimeout(liveToastTimer);
    liveToastTimer = null;
  }
  el.liveToast.hidden = true;

  releaseWakeLock();
  resetCameraState();
  el.phonePaused.hidden = true;
  setMode('onboarding');
  clearOnboardingError();
  setStartBusy(false);
  renderDeviceSelects();
  updatePhoneUI();
  void reason;
}

// ---------- Sheet ----------
function openSheet() {
  if (!sessionActive) return;
  updatePhoneUI();
  lastFocused = document.activeElement;
  el.sheet.hidden = false;
  el.sheetBackdrop.hidden = false;
  requestAnimationFrame(() => {
    try {
      el.sheetClose.focus({ preventScroll: true });
    } catch {
      // Ignore focus errors.
    }
  });
}

function closeSheet() {
  if (el.sheet.hidden) return;
  el.sheet.hidden = true;
  el.sheetBackdrop.hidden = true;
  if (lastFocused && typeof lastFocused.focus === 'function') {
    try {
      lastFocused.focus({ preventScroll: true });
    } catch {
      // Ignore.
    }
  }
  lastFocused = null;
}

function trapSheetFocus(event) {
  if (event.key !== 'Tab' || el.sheet.hidden) return;
  const focusable = $$('button:not(:disabled), select:not(:disabled), input:not(:disabled)', el.sheet).filter((node) => node.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

async function togglePhoneFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    showLiveNotice('Fullscreen is not available here.', 1800);
  }
}

// ---------- Events ----------
function bindEvents() {
  el.startBtn.addEventListener('click', startSharing);

  el.micBtn.addEventListener('click', () => setMicMuted(!micMuted));
  el.flipBtn.addEventListener('click', () => switchToNextCamera());
  el.pauseBtn.addEventListener('click', () => setVideoEnabled(!videoEnabled));
  el.moreBtn.addEventListener('click', openSheet);
  el.sheetClose.addEventListener('click', closeSheet);
  el.sheetBackdrop.addEventListener('click', closeSheet);
  el.stopBtn.addEventListener('click', () => {
    closeSheet();
    stopSharing();
  });
  el.fullscreenPhoneBtn.addEventListener('click', togglePhoneFullscreen);
  document.addEventListener('fullscreenchange', () => {
    setIcon(el.fullscreenPhoneIcon, document.fullscreenElement ? 'minimize' : 'maximize', 18);
  });

  el.cameraSelect.addEventListener('change', () => switchCameraByDeviceId(el.cameraSelect.value));
  el.micSelect.addEventListener('change', () => switchMicrophoneByDeviceId(el.micSelect.value));

  el.qualityOptions.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-quality]');
    if (button) setQuality(button.dataset.quality);
  });
  el.qualityOptions.addEventListener('keydown', (event) => {
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const currentIndex = qualityButtons.findIndex((button) => button.dataset.quality === currentQuality);
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
    const next = qualityButtons[(currentIndex + step + qualityButtons.length) % qualityButtons.length];
    setQuality(next.dataset.quality);
    next.focus();
  });

  el.torchBtn.addEventListener('click', toggleTorch);
  el.zoomRange.addEventListener('input', () => {
    currentZoom = clamp(Number(el.zoomRange.value) || zoomRange.min, zoomRange.min, zoomRange.max);
    el.zoomValue.textContent = `${currentZoom.toFixed(1)}×`;
    if (zoomApplyTimer) clearTimeout(zoomApplyTimer);
    zoomApplyTimer = setTimeout(applyZoom, 70);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !el.sheet.hidden) closeSheet();
  });
  el.sheet.addEventListener('keydown', trapSheetFocus);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !sessionActive) return;
    if (!wakeLockSentinel) requestWakeLock();
    if (!ws) {
      if (wsReconnectTimer) {
        clearTimeout(wsReconnectTimer);
        wsReconnectTimer = null;
      }
      wsReconnectDelay = 500;
      connectPhoneSocket();
    } else if (ws.readyState === 1) {
      sendHello();
      sendStateNow();
    }
  });

  window.addEventListener('pagehide', () => {
    pageUnloading = true;
    if (wsReconnectTimer) clearTimeout(wsReconnectTimer);
    if (statsTimer) clearInterval(statsTimer);
    if (videoTrack) {
      videoTrack.onended = null;
      try {
        videoTrack.stop();
      } catch {
        // Ignore.
      }
    }
  });
}

// ---------- Boot ----------
async function init() {
  bindEvents();
  resolveToken();
  updateQualityUI();
  updatePhoneUI();
  await checkToken();
}

init();
