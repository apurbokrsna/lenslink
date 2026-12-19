import { hydrateIcons, icon } from '/assets/icons.js';

hydrateIcons();

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const DEFAULT_STATE = Object.freeze({
  streaming: false,
  cameraLabel: '',
  cameraFacing: 'unknown',
  micLabel: '',
  micMuted: false,
  videoEnabled: true,
  quality: '720p',
  torch: false,
  hasTorch: false,
  hasZoom: false,
  zoom: null,
  hasAudio: true,
  peersConnected: 0,
  peersTotal: 0,
  bitrateKbps: 0,
  fps: 0,
  width: 0,
  height: 0,
  rttMs: 0,
  transport: 'unknown',
  since: 0,
  wakeLock: false,
});

const DEFAULT_CONNECT_TITLE = 'Phone found. Starting the stream…';
const DEFAULT_CONNECT_SUB = 'This usually takes a second.';
const SLOW_CONNECT_TITLE = 'Still waiting for video…';
const SLOW_CONNECT_SUB = 'Check that the phone screen is still on the LensLink page, or retry the stream.';

const VIRTUAL_OUTPUT_RE = /(cable input|vb-audio|voicemeeter|virtual cable|virtual audio|vb cable)/i;
const OUTPUT_PREF_KEY = 'lenslink.audioOutputId';

const el = {
  statusPill: $('#status-pill'),
  statusText: $('#status-text'),
  recordingsCount: $('#recordings-count'),
  openRecordings: $('#open-recordings'),
  openHelp: $('#open-help'),
  stageCard: $('#stage-card'),
  stage: $('#stage'),
  remoteVideo: $('#remote-video'),
  stageTop: $('#stage-top'),
  liveBadge: $('#live-badge'),
  liveLabel: $('#live-label'),
  chipQuality: $('#chip-quality'),
  chipFps: $('#chip-fps'),
  chipLatency: $('#chip-latency'),
  pausedOverlay: $('#paused-overlay'),
  resumeVideoBtn: $('#resume-video-btn'),
  connectOverlay: $('#connect-overlay'),
  connectFootText: $('#connect-foot-text'),
  qrImage: $('#qr-image'),
  qrNetworkLabel: $('#qr-network-label'),
  connectingOverlay: $('#connecting-overlay'),
  connectingTitle: $('#connecting-title'),
  connectingSub: $('#connecting-sub'),
  connectingRetry: $('#connecting-retry'),
  stageToolbar: $('#stage-toolbar'),
  audioToggleBtn: $('#audio-toggle-btn'),
  audioToggleIcon: $('#audio-toggle-icon'),
  audioToggleLabel: $('#audio-toggle-label'),
  recordBtn: $('#record-btn'),
  recordBtnIcon: $('#record-btn-icon'),
  recordLabel: $('#record-label'),
  snapshotBtn: $('#snapshot-btn'),
  mirrorBtn: $('#mirror-btn'),
  fitBtn: $('#fit-btn'),
  fitLabel: $('#fit-label'),
  fullscreenBtn: $('#fullscreen-btn'),
  fullscreenIcon: $('#fullscreen-icon'),
  audioRouteStatus: $('#audio-route-status'),
  audioSwitch: $('#audio-switch'),
  audioLevelFill: $('#audio-level-fill'),
  audioOutput: $('#audio-output'),
  refreshOutputs: $('#refresh-outputs'),
  outputsNote: $('#outputs-note'),
  unlockOutputs: $('#unlock-outputs'),
  audioHintLink: $('#audio-hint-link'),
  remoteSubtitle: $('#remote-subtitle'),
  remoteFlip: $('#remote-flip'),
  remotePause: $('#remote-pause'),
  remotePauseIcon: $('#remote-pause-icon'),
  remotePauseLabel: $('#remote-pause-label'),
  remoteMute: $('#remote-mute'),
  remoteMuteIcon: $('#remote-mute-icon'),
  remoteMuteLabel: $('#remote-mute-label'),
  sideTabs: $$('.side-tab'),
  liveTabDot: $('#live-tab-dot'),
  pairDesc: $('#pair-desc'),
  miniQr: $('#mini-qr'),
  pairStatus: $('#pair-status'),
  pairStatusText: $('#pair-status-text'),
  pairBoxTitle: $('#pair-box-title'),
  pairBoxSub: $('#pair-box-sub'),
  phoneUrl: $('#phone-url'),
  copyPhoneUrl: $('#copy-phone-url'),
  pairNetwork: $('#pair-network'),
  noLanWarning: $('#no-lan-warning'),
  livePanelTitle: $('#live-panel-title'),
  livePanelSub: $('#live-panel-sub'),
  deviceName: $('#device-name'),
  deviceMeta: $('#device-meta'),
  statResolution: $('#stat-resolution'),
  statFps: $('#stat-fps'),
  statBitrate: $('#stat-bitrate'),
  statRtt: $('#stat-rtt'),
  statCamera: $('#stat-camera'),
  statTransport: $('#stat-transport'),
  outputsCount: $('#outputs-count'),
  outputsList: $('#outputs-list'),
  signalBars: $('#signal-bars'),
  signalLabel: $('#signal-label'),
  retryStream: $('#retry-stream'),
  obsCheck: $('#obs-check'),
  cableCheck: $('#cable-check'),
  obsUrl: $('#obs-url'),
  copyObsUrl: $('#copy-obs-url'),
  callsRouteAudio: $('#calls-route-audio'),
  callsRouteLabel: $('#calls-route-label'),
  monitorAudio: $('#monitor-audio'),
  helpDialog: $('#help-dialog'),
  recordingsDialog: $('#recordings-dialog'),
  recordingsEmpty: $('#recordings-empty'),
  recordingsList: $('#recordings-list'),
  toastRegion: $('#toast-region'),
};

// ---------- Session & connection state ----------
let session = null;
let ws = null;
let wsClosedByPage = false;
let reconnectTimer = null;
let reconnectDelay = 500;
let receiverId = null;
let iceServers = [];
let phoneOnline = false;
let phoneInfo = null;
let phoneState = { ...DEFAULT_STATE };
let receivers = [];
let activeTab = 'pair';
let hasAutoSwitchedTab = false;

// ---------- Peer connection state ----------
let pc = null;
let currentPcId = null;
let pendingCandidates = new Map();
let remoteStream = null;
let videoTrack = null;
let audioTrack = null;
let live = false;
let offerSeq = 0;
let connectingTimer = null;
let connectingTimedOut = false;
let lastRestartAt = 0;

// ---------- Stats state ----------
let statsTimer = null;
let lastStats = { ts: 0, bytes: 0, frames: 0, framesTs: 0 };
let currentStats = { kbps: 0, fps: 0, width: 0, height: 0, rtt: 0, transport: 'unknown', lossPct: 0 };

// ---------- Audio routing state ----------
let audioCtx = null;
let analyser = null;
let analyserData = null;
let audioSourceNode = null;
let meterRaf = null;
let meterLevel = 0;
let outputDevices = [];
let selectedOutputId = '';
let hasStoredOutputPref = false;
let appliedSinkId = null;
let audioRouteWanted = false;

// ---------- Recording state ----------
let isRecording = false;
let recordingSession = null;
let recordTimer = null;
let recordings = [];
let recordingSeq = 0;

// ---------- Preview preferences ----------
let mirrorPreview = false;
let fillFrame = false;

// ---------- Small helpers ----------
function setIcon(target, name, size = 18) {
  if (target) target.innerHTML = icon(name, size);
}

function normalizeState(raw) {
  return { ...DEFAULT_STATE, ...(raw && typeof raw === 'object' ? raw : {}) };
}

function normSinkId(id) {
  return !id || id === 'default' ? '' : id;
}

function isVirtualOutput(device) {
  return Boolean(device) && VIRTUAL_OUTPUT_RE.test(device.label || '');
}

function getVirtualOutput() {
  return outputDevices.find(isVirtualOutput) || null;
}

function currentOutputValue() {
  return normSinkId(selectedOutputId);
}

function isRoutingToVirtual() {
  const virtual = getVirtualOutput();
  return Boolean(virtual) && currentOutputValue() === normSinkId(virtual.deviceId);
}

function audioAvailable() {
  return Boolean(phoneOnline && phoneState.hasAudio && audioTrack);
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function formatClock(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${pad2(total % 60)}`;
}

function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0 ? `${hours}:${pad2(minutes)}:${pad2(seconds)}` : `${minutes}:${pad2(seconds)}`;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatBitrate(kbps) {
  if (!kbps || kbps <= 0) return '—';
  if (kbps >= 1000) return `${(kbps / 1000).toFixed(kbps >= 10_000 ? 0 : 1)} Mbps`;
  return `${Math.round(kbps)} kbps`;
}

function formatStamp(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}_${pad2(date.getHours())}-${pad2(date.getMinutes())}-${pad2(date.getSeconds())}`;
}

function showToast(message, kind = 'ok') {
  if (!el.toastRegion) return;
  while (el.toastRegion.children.length >= 3) el.toastRegion.firstElementChild.remove();
  const toast = document.createElement('div');
  toast.className = `toast${kind === 'error' ? ' is-error' : ''}`;
  toast.setAttribute('role', 'status');
  const iconWrap = document.createElement('span');
  iconWrap.innerHTML = icon(kind === 'error' ? 'alert' : 'check', 16);
  const text = document.createElement('span');
  text.textContent = message;
  toast.append(iconWrap, text);
  el.toastRegion.append(toast);
  setTimeout(() => {
    toast.classList.add('is-leaving');
    setTimeout(() => toast.remove(), 240);
  }, 2800);
}

async function copyText(text, okMessage) {
  if (!text) return;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    showToast(okMessage);
  } catch {
    showToast('Could not copy automatically — select the text and copy it manually.', 'error');
  }
}

// ---------- Session ----------
async function refreshSession() {
  const response = await fetch('/api/session', { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  session = await response.json();
  el.qrImage.src = session.qrDataUrl;
  el.miniQr.src = session.qrDataUrl;
  el.phoneUrl.textContent = session.phoneUrl;
  el.phoneUrl.title = session.phoneUrl;
  el.obsUrl.textContent = session.receiveUrl;
  const networkLabel = session.hasLan ? `${session.interfaceName} · ${session.primaryAddress}` : 'No network found';
  el.qrNetworkLabel.textContent = networkLabel;
  el.pairNetwork.textContent = session.hasLan ? `${session.interfaceName} · ${session.primaryAddress}` : 'Not connected';
  el.noLanWarning.hidden = Boolean(session.hasLan);
  el.connectFootText.textContent = 'Waiting for your phone to join…';
}

// ---------- WebSocket signaling ----------
function sendWs(message) {
  if (!ws || ws.readyState !== 1) return false;
  try {
    ws.send(JSON.stringify(message));
    return true;
  } catch {
    return false;
  }
}

function sendSignal(data) {
  return sendWs({ type: 'signal', data });
}

function connectSocket() {
  if (wsClosedByPage) return;
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let socket;
  try {
    socket = new WebSocket(`${protocol}//${location.host}/ws?role=receiver&kind=host`);
  } catch {
    scheduleReconnect();
    return;
  }
  ws = socket;

  socket.onopen = () => {
    if (ws !== socket) return;
    reconnectDelay = 500;
  };

  socket.onmessage = (event) => {
    if (ws !== socket) return;
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message && typeof message.type === 'string') handleSocketMessage(message);
  };

  socket.onclose = () => {
    if (ws !== socket) return;
    ws = null;
    if (wsClosedByPage) return;
    handleSocketClosed();
    scheduleReconnect();
  };

  socket.onerror = () => {};
}

function scheduleReconnect() {
  if (wsClosedByPage || reconnectTimer) return;
  const delay = reconnectDelay;
  reconnectDelay = Math.min(4000, Math.round(reconnectDelay * 1.6));
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectSocket();
  }, delay);
}

function handleSocketClosed() {
  receiverId = null;
  phoneOnline = false;
  phoneInfo = null;
  phoneState = { ...DEFAULT_STATE };
  receivers = [];
  offerSeq += 1;
  closePeerConnection();
  render();
}

function handleSocketMessage(message) {
  switch (message.type) {
    case 'welcome': {
      receiverId = message.receiverId || null;
      iceServers = Array.isArray(message.iceServers) ? message.iceServers : [];
      receivers = Array.isArray(message.receivers) ? message.receivers : [];
      phoneOnline = Boolean(message.phoneOnline);
      phoneInfo = message.phoneInfo || null;
      phoneState = normalizeState(message.phoneState);
      offerSeq += 1;
      closePeerConnection();
      render();
      break;
    }
    case 'receivers': {
      receivers = Array.isArray(message.receivers) ? message.receivers : [];
      render();
      break;
    }
    case 'phone-status': {
      phoneOnline = Boolean(message.online);
      phoneInfo = message.info || null;
      phoneState = normalizeState(message.state);
      if (Array.isArray(message.receivers)) receivers = message.receivers;
      offerSeq += 1;
      closePeerConnection();
      render();
      break;
    }
    case 'phone-info': {
      phoneInfo = message.info || null;
      render();
      break;
    }
    case 'phone-state': {
      const previous = phoneState;
      phoneState = normalizeState(message.state);
      if (previous.hasAudio !== phoneState.hasAudio) applyAudioOutput();
      render();
      break;
    }
    case 'signal': {
      if (message.from === 'phone') handleSignal(message.data);
      break;
    }
    case 'error': {
      showToast(message.message || 'LensLink reported a problem.', 'error');
      break;
    }
    default:
      break;
  }
}

// ---------- WebRTC receiver ----------
function scheduleRestartRequest(auto = false) {
  if (!phoneOnline) return;
  const now = Date.now();
  if (auto && now - lastRestartAt < 4000) return;
  lastRestartAt = now;
  sendWs({ type: 'control', action: 'restart-stream' });
}

function stopStats(reset = true) {
  if (statsTimer) {
    clearInterval(statsTimer);
    statsTimer = null;
  }
  if (reset) {
    lastStats = { ts: 0, bytes: 0, frames: 0, framesTs: 0 };
    currentStats = { kbps: 0, fps: 0, width: 0, height: 0, rtt: 0, transport: 'unknown', lossPct: 0 };
  }
}

function startStats() {
  stopStats(false);
  lastStats = { ts: 0, bytes: 0, frames: 0, framesTs: 0 };
  currentStats = { kbps: 0, fps: 0, width: 0, height: 0, rtt: 0, transport: 'unknown', lossPct: 0 };
  statsTimer = setInterval(pollStats, 1000);
  pollStats();
}

async function pollStats() {
  const myPc = pc;
  if (!myPc || !live) return;
  let report;
  try {
    report = await myPc.getStats();
  } catch {
    return;
  }
  if (myPc !== pc) return;

  let inboundVideo = null;
  let selectedPairId = null;
  report.forEach((stat) => {
    if (stat.type === 'inbound-rtp' && (stat.kind === 'video' || stat.mediaType === 'video')) inboundVideo = stat;
    if (stat.type === 'transport' && stat.selectedCandidatePairId) selectedPairId = stat.selectedCandidatePairId;
  });

  let pair = selectedPairId ? report.get(selectedPairId) : null;
  if (!pair) {
    report.forEach((stat) => {
      if (stat.type === 'candidate-pair' && stat.state === 'succeeded' && (stat.selected || stat.nominated) && (!pair || stat.selected)) pair = stat;
    });
  }

  const now = performance.now();
  if (inboundVideo) {
    const bytes = Number(inboundVideo.bytesReceived) || 0;
    if (lastStats.ts && bytes >= lastStats.bytes) {
      currentStats.kbps = Math.max(0, Math.round(((bytes - lastStats.bytes) * 8) / Math.max(1, now - lastStats.ts)));
    }
    lastStats.bytes = bytes;
    lastStats.ts = now;

    let computedFps = Number(inboundVideo.framesPerSecond) || 0;
    if (Number.isFinite(inboundVideo.framesDecoded)) {
      if (lastStats.framesTs && inboundVideo.framesDecoded >= lastStats.frames) {
        const deltaFps = ((inboundVideo.framesDecoded - lastStats.frames) * 1000) / Math.max(1, now - lastStats.framesTs);
        if (deltaFps > 0 && deltaFps < 130) computedFps = deltaFps;
      }
      lastStats.frames = inboundVideo.framesDecoded;
      lastStats.framesTs = now;
    }
    currentStats.fps = Math.round(computedFps || phoneState.fps || 0);
    currentStats.width = inboundVideo.frameWidth || el.remoteVideo.videoWidth || phoneState.width || 0;
    currentStats.height = inboundVideo.frameHeight || el.remoteVideo.videoHeight || phoneState.height || 0;
    if (Number.isFinite(inboundVideo.packetsLost) && Number.isFinite(inboundVideo.packetsReceived)) {
      const total = inboundVideo.packetsLost + inboundVideo.packetsReceived;
      currentStats.lossPct = total > 0 ? (inboundVideo.packetsLost / total) * 100 : 0;
    }
  }

  if (pair) {
    if (typeof pair.currentRoundTripTime === 'number') currentStats.rtt = Math.round(pair.currentRoundTripTime * 1000);
    const local = pair.localCandidateId ? report.get(pair.localCandidateId) : null;
    const remote = pair.remoteCandidateId ? report.get(pair.remoteCandidateId) : null;
    currentStats.transport = local?.candidateType === 'relay' || remote?.candidateType === 'relay' ? 'relay' : 'direct';
  } else if (currentStats.rtt === 0 && phoneState.rttMs) {
    currentStats.rtt = phoneState.rttMs;
  }

  if (myPc === pc) updateLiveStatsUI();
}

function resetAnalyser() {
  if (audioSourceNode) {
    try {
      audioSourceNode.disconnect();
    } catch {
      // Already disconnected.
    }
    audioSourceNode = null;
  }
  if (analyser) {
    try {
      analyser.disconnect();
    } catch {
      // Already disconnected.
    }
    analyser = null;
    analyserData = null;
  }
  if (meterRaf) {
    cancelAnimationFrame(meterRaf);
    meterRaf = null;
  }
  setMeterLevel(0);
}

function setMeterLevel(value) {
  const level = Math.min(1, Math.max(0, Number(value) || 0));
  meterLevel = level < 0.004 ? 0 : level;
  if (!el.audioLevelFill) return;
  el.audioLevelFill.style.clipPath = `inset(0 ${((1 - meterLevel) * 100).toFixed(1)}% 0 0)`;
  el.audioLevelFill.dataset.level = meterLevel.toFixed(3);
}

function ensureAudioGraph() {
  if (!audioTrack) return;
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtor) return;
  if (!audioCtx) audioCtx = new AudioCtor();
  if (!analyser) {
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.65;
    analyserData = new Uint8Array(analyser.fftSize);
  }
  if (audioSourceNode) {
    try {
      audioSourceNode.disconnect();
    } catch {
      // Ignore.
    }
  }
  try {
    audioSourceNode = audioCtx.createMediaStreamSource(new MediaStream([audioTrack]));
    audioSourceNode.connect(analyser);
  } catch (error) {
    console.warn('Could not attach audio meter:', error);
  }
  startMeterLoop();
}

function startMeterLoop() {
  if (meterRaf) return;
  const tick = () => {
    meterRaf = requestAnimationFrame(tick);
    if (!analyser || !analyserData) {
      if (meterLevel !== 0) setMeterLevel(0);
      return;
    }
    analyser.getByteTimeDomainData(analyserData);
    let sum = 0;
    for (let i = 0; i < analyserData.length; i += 1) {
      const value = (analyserData[i] - 128) / 128;
      sum += value * value;
    }
    const rms = Math.sqrt(sum / analyserData.length);
    const target = Math.min(1, Math.pow(Math.max(0, rms) * 4.2, 0.62));
    const nextLevel = meterLevel + (target - meterLevel) * (target > meterLevel ? 0.55 : 0.14);
    setMeterLevel(nextLevel);
  };
  meterRaf = requestAnimationFrame(tick);
}

function setLive(value) {
  if (live === value) return;
  live = value;
  if (live) startStats();
  else stopStats();
}

function markLiveIfReady() {
  if (live) return;
  if (!pc || !remoteStream) return;
  const track = videoTrack || remoteStream.getVideoTracks()[0];
  if (!track || track.muted) return;
  if (el.remoteVideo.videoWidth === 0 || el.remoteVideo.videoHeight === 0) return;
  setLive(true);
  render();
}

function closePeerConnection() {
  if (recordingSession) stopRecording({ reason: 'connection-ended' });
  if (pc) {
    const old = pc;
    pc = null;
    old.onicecandidate = null;
    old.ontrack = null;
    old.onconnectionstatechange = null;
    old.oniceconnectionstatechange = null;
    try {
      old.close();
    } catch {
      // Already closed.
    }
  }
  currentPcId = null;
  pendingCandidates = new Map();
  stopStats();
  resetAnalyser();
  if (remoteStream) {
    for (const track of remoteStream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Ignore.
      }
    }
  }
  remoteStream = null;
  videoTrack = null;
  audioTrack = null;
  el.remoteVideo.srcObject = null;
  el.monitorAudio.pause();
  el.monitorAudio.srcObject = null;
  el.monitorAudio.muted = true;
  appliedSinkId = null;
  setLive(false);
}

function bindVideoTrack(track) {
  track.onmute = () => {
    if (videoTrack !== track) return;
    setLive(false);
    render();
  };
  track.onunmute = () => {
    if (videoTrack === track) markLiveIfReady();
  };
  track.onended = () => {
    if (videoTrack !== track) return;
    setLive(false);
    render();
    scheduleRestartRequest(true);
  };
}

function bindAudioTrack(track) {
  track.onended = () => {
    if (audioTrack !== track) return;
    audioTrack = null;
    resetAnalyser();
    el.monitorAudio.muted = true;
    render();
    scheduleRestartRequest(true);
  };
}

function createPeer(pcId) {
  currentPcId = pcId;
  if (!pendingCandidates.has(pcId)) pendingCandidates.set(pcId, []);
  const myPc = new RTCPeerConnection({ iceServers, bundlePolicy: 'max-bundle' });
  pc = myPc;
  remoteStream = new MediaStream();
  el.remoteVideo.srcObject = remoteStream;
  el.monitorAudio.srcObject = remoteStream;
  el.monitorAudio.muted = true;
  appliedSinkId = null;
  el.remoteVideo.play().catch(() => {});

  myPc.onicecandidate = (event) => {
    if (pc !== myPc) return;
    sendSignal({
      kind: 'candidate',
      pcId,
      candidate: event.candidate
        ? { candidate: event.candidate.candidate, sdpMid: event.candidate.sdpMid, sdpMLineIndex: event.candidate.sdpMLineIndex, usernameFragment: event.candidate.usernameFragment }
        : null,
    });
  };

  myPc.ontrack = (event) => {
    if (pc !== myPc) return;
    const track = event.track;
    if (remoteStream && !remoteStream.getTracks().includes(track)) remoteStream.addTrack(track);
    if (track.kind === 'video') {
      videoTrack = track;
      bindVideoTrack(track);
    } else if (track.kind === 'audio') {
      audioTrack = track;
      bindAudioTrack(track);
      ensureAudioGraph();
      applyAudioOutput();
    }
    render();
  };

  myPc.onconnectionstatechange = () => {
    if (pc !== myPc) return;
    const state = myPc.connectionState;
    if (state === 'failed') {
      setLive(false);
      render();
      scheduleRestartRequest(true);
    } else if (state === 'connected') {
      markLiveIfReady();
    }
  };

  myPc.oniceconnectionstatechange = () => {
    if (pc !== myPc) return;
    if (myPc.iceConnectionState === 'failed') {
      setLive(false);
      render();
      scheduleRestartRequest(true);
    }
  };
}

async function flushCandidates(pcId) {
  const queue = pendingCandidates.get(pcId);
  if (!queue || !pc) return;
  pendingCandidates.set(pcId, []);
  for (const candidate of queue) {
    try {
      await pc.addIceCandidate(candidate);
    } catch (error) {
      console.warn('Could not add queued ICE candidate:', error);
    }
  }
}

async function handleOffer(data) {
  if (!phoneOnline || !data || data.kind !== 'offer' || typeof data.sdp !== 'string' || !data.pcId) return;
  const incomingPcId = data.pcId;
  const seq = ++offerSeq;
  try {
    if (!pc || currentPcId !== incomingPcId) {
      closePeerConnection();
      if (seq !== offerSeq) return;
      createPeer(incomingPcId);
    }
    const myPc = pc;
    await myPc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
    if (seq !== offerSeq || pc !== myPc) return;
    await flushCandidates(incomingPcId);
    if (seq !== offerSeq || pc !== myPc) return;
    const answer = await myPc.createAnswer();
    if (seq !== offerSeq || pc !== myPc) return;
    await myPc.setLocalDescription(answer);
    if (seq !== offerSeq || pc !== myPc) return;
    sendSignal({ kind: 'answer', sdp: myPc.localDescription.sdp, pcId: incomingPcId });
  } catch (error) {
    if (seq !== offerSeq) return;
    console.warn('Offer negotiation failed:', error);
    showToast('Video negotiation hiccup — retrying…', 'error');
    scheduleRestartRequest(true);
  }
}

async function handleRemoteCandidate(data) {
  if (!data || data.kind !== 'candidate' || !data.pcId) return;
  const candidate = data.candidate || null;
  if (!pc || currentPcId !== data.pcId || !pc.remoteDescription) {
    if (!pendingCandidates.has(data.pcId)) pendingCandidates.set(data.pcId, []);
    pendingCandidates.get(data.pcId).push(candidate);
    return;
  }
  try {
    await pc.addIceCandidate(candidate);
  } catch (error) {
    console.warn('Could not add ICE candidate:', error);
  }
}

function handleSignal(data) {
  if (!data || typeof data !== 'object') return;
  if (data.kind === 'offer') handleOffer(data);
  else if (data.kind === 'candidate') handleRemoteCandidate(data);
}

async function applyAudioOutput() {
  const canPlay = audioAvailable();
  const shouldPlay = audioRouteWanted && canPlay;
  el.monitorAudio.muted = !shouldPlay;

  if (typeof el.monitorAudio.setSinkId === 'function') {
    const target = currentOutputValue();
    if (appliedSinkId !== target) {
      try {
        await el.monitorAudio.setSinkId(target);
        appliedSinkId = target;
      } catch (error) {
        console.warn('Could not select audio output:', error);
        if (shouldPlay) showToast('Could not use that audio output. Pick another one.', 'error');
      }
    }
  }

  if (shouldPlay) {
    try {
      await el.monitorAudio.play();
    } catch (error) {
      if (error && error.name === 'NotAllowedError') showToast('Press the Audio button once to allow playback.', 'error');
    }
  }
}

async function setAudioRoute(wanted) {
  if (wanted && !audioAvailable()) {
    showToast('Connect a phone with a microphone first.', 'error');
    return;
  }
  audioRouteWanted = Boolean(wanted);
  if (audioRouteWanted && audioCtx && audioCtx.state === 'suspended') {
    try {
      await audioCtx.resume();
    } catch {
      // Resume will be retried on the next pointer gesture.
    }
  }
  await applyAudioOutput();
  render();
}

async function toggleAudioRoute() {
  const active = audioRouteWanted && audioAvailable();
  await setAudioRoute(!active);
}

// ---------- Recording & snapshots ----------
function bestRecorderMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=h264,opus', 'video/webm', 'video/mp4;codecs=h264,aac', 'video/mp4'];
  return candidates.find((type) => {
    try {
      return MediaRecorder.isTypeSupported(type);
    } catch {
      return false;
    }
  }) || '';
}

function autoDownload(item) {
  const anchor = document.createElement('a');
  anchor.href = item.url;
  anchor.download = item.name;
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}

function renderRecordingsList() {
  el.recordingsCount.hidden = recordings.length === 0;
  el.recordingsCount.textContent = String(recordings.length);
  el.recordingsEmpty.hidden = recordings.length > 0;
  el.recordingsList.replaceChildren();

  for (const item of recordings) {
    const row = document.createElement('li');
    row.className = 'rec-row';

    const badge = document.createElement('span');
    badge.className = 'rec-icon';
    badge.innerHTML = icon('recordings', 18);

    const info = document.createElement('div');
    info.className = 'rec-info';
    const name = document.createElement('strong');
    name.textContent = item.name;
    const meta = document.createElement('span');
    meta.textContent = `${formatDuration(item.duration)} · ${formatBytes(item.size)}`;
    info.append(name, meta);

    const download = document.createElement('button');
    download.type = 'button';
    download.className = 'btn btn-soft btn-icon';
    download.title = 'Download again';
    download.setAttribute('aria-label', `Download ${item.name}`);
    download.innerHTML = icon('download', 16);
    download.addEventListener('click', () => autoDownload(item));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn-quiet btn-icon';
    remove.title = 'Delete recording';
    remove.setAttribute('aria-label', `Delete ${item.name}`);
    remove.innerHTML = icon('trash', 16);
    remove.addEventListener('click', () => {
      recordings = recordings.filter((entry) => entry.id !== item.id);
      URL.revokeObjectURL(item.url);
      renderRecordingsList();
    });

    row.append(badge, info, download, remove);
    el.recordingsList.append(row);
  }
}

function finalizeRecording(session) {
  if (!session || session.finalized) return;
  session.finalized = true;
  if (!session.chunks.length) {
    showToast('The recording was empty.', 'error');
    return;
  }
  const mime = (session.rec.mimeType || session.mime || 'video/webm').split(';')[0] || 'video/webm';
  const blob = new Blob(session.chunks, { type: mime });
  const extension = mime.includes('mp4') ? 'mp4' : 'webm';
  const started = new Date(session.startedAt);
  const item = {
    id: ++recordingSeq,
    name: `lenslink-${formatStamp(started)}.${extension}`,
    size: blob.size,
    duration: session.duration || Date.now() - session.startedAt,
    url: URL.createObjectURL(blob),
    createdAt: new Date().toISOString(),
  };
  recordings.unshift(item);
  renderRecordingsList();
  autoDownload(item);
  showToast(session.reason === 'connection-ended' ? 'Recording saved before the connection closed.' : 'Recording saved to Downloads.');
}

function startRecording() {
  if (isRecording) return;
  if (!live || !pc || !videoTrack) {
    showToast('Connect your phone before recording.', 'error');
    return;
  }
  if (typeof MediaRecorder === 'undefined') {
    showToast('This browser does not support recording.', 'error');
    return;
  }
  try {
    const stream = new MediaStream();
    stream.addTrack(videoTrack);
    if (audioTrack && phoneState.hasAudio) stream.addTrack(audioTrack);
    const mime = bestRecorderMime();
    const pixels = (currentStats.width || phoneState.width || 1280) * (currentStats.height || phoneState.height || 720);
    const videoBitsPerSecond = pixels >= 1920 * 1080 ? 5_000_000 : pixels >= 1280 * 720 ? 3_500_000 : 2_000_000;
    const options = { videoBitsPerSecond, audioBitsPerSecond: 128_000 };
    if (mime) options.mimeType = mime;
    const rec = new MediaRecorder(stream, options);
    const session = {
      rec,
      chunks: [],
      startedAt: Date.now(),
      duration: 0,
      reason: '',
      mime: rec.mimeType || mime || 'video/webm',
      finalized: false,
    };
    rec.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) session.chunks.push(event.data);
    };
    rec.onstop = () => finalizeRecording(session);
    rec.onerror = (event) => {
      console.warn('MediaRecorder error:', event.error || event);
      showToast('Recording stopped unexpectedly.', 'error');
      if (recordingSession === session) {
        recordingSession = null;
        isRecording = false;
        if (recordTimer) {
          clearInterval(recordTimer);
          recordTimer = null;
        }
        updateRecordUI();
      }
      finalizeRecording(session);
    };
    rec.start(1000);
    recordingSession = session;
    isRecording = true;
    recordTimer = setInterval(() => {
      if (recordingSession === session) {
        el.recordLabel.textContent = formatClock(Date.now() - session.startedAt);
      }
    }, 250);
    updateRecordUI();
    showToast('Recording started.');
  } catch (error) {
    console.warn('Could not start recording:', error);
    showToast('Could not start recording in this browser.', 'error');
  }
}

function stopRecording({ reason = '' } = {}) {
  const session = recordingSession;
  if (!session) return;
  recordingSession = null;
  isRecording = false;
  if (recordTimer) {
    clearInterval(recordTimer);
    recordTimer = null;
  }
  session.duration = Date.now() - session.startedAt;
  session.reason = reason;
  try {
    if (session.rec.state !== 'inactive') {
      try {
        session.rec.requestData();
      } catch {
        // requestData is best-effort.
      }
      session.rec.stop();
    } else {
      finalizeRecording(session);
    }
  } catch (error) {
    console.warn('Could not stop recorder cleanly:', error);
    finalizeRecording(session);
  }
  updateRecordUI();
}

function toggleRecording() {
  if (isRecording) stopRecording();
  else startRecording();
}

function flashStage() {
  el.stage.classList.remove('is-flashing');
  void el.stage.offsetWidth;
  el.stage.classList.add('is-flashing');
  setTimeout(() => el.stage.classList.remove('is-flashing'), 420);
}

function takeSnapshot() {
  if (!live || el.remoteVideo.videoWidth === 0) {
    showToast('Connect your phone before taking a snapshot.', 'error');
    return;
  }
  const width = el.remoteVideo.videoWidth;
  const height = el.remoteVideo.videoHeight;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) {
    showToast('Snapshot failed in this browser.', 'error');
    return;
  }
  context.drawImage(el.remoteVideo, 0, 0, width, height);
  canvas.toBlob((blob) => {
    if (!blob) {
      showToast('Snapshot failed.', 'error');
      return;
    }
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `lenslink-${formatStamp(new Date())}.png`;
    anchor.style.display = 'none';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    flashStage();
    showToast('Snapshot saved to Downloads.');
  }, 'image/png');
}

// ---------- Audio outputs ----------
function persistOutputPreference() {
  try {
    if (hasStoredOutputPref) localStorage.setItem(OUTPUT_PREF_KEY, currentOutputValue());
    else localStorage.removeItem(OUTPUT_PREF_KEY);
  } catch {
    // Storage might be disabled; the preference simply won't persist.
  }
}

function loadOutputPreference() {
  try {
    const stored = localStorage.getItem(OUTPUT_PREF_KEY);
    if (stored !== null) {
      hasStoredOutputPref = true;
      selectedOutputId = normSinkId(stored);
    }
  } catch {
    hasStoredOutputPref = false;
  }
}

function outputOptionLabel(device, index) {
  const base = device.label || (normSinkId(device.deviceId) === '' ? 'System default output' : `Audio output ${index + 1}`);
  return isVirtualOutput(device) ? `${base} · virtual mic` : base;
}

function outputLabelFor(id) {
  const target = normSinkId(id);
  const match = outputDevices.find((device) => normSinkId(device.deviceId) === target);
  if (match && match.label) return match.label;
  if (target === '') return 'System default output';
  return 'selected output';
}

function renderAudioOutputs() {
  const options = [];
  const seen = new Set();

  const defaultDevice = outputDevices.find((device) => normSinkId(device.deviceId) === '');
  const defaultOption = document.createElement('option');
  defaultOption.value = '';
  defaultOption.textContent = defaultDevice && defaultDevice.label ? `${defaultDevice.label}${isVirtualOutput(defaultDevice) ? ' · virtual mic' : ''}` : 'System default output';
  options.push(defaultOption);
  seen.add('');

  outputDevices.forEach((device, index) => {
    const value = normSinkId(device.deviceId);
    if (seen.has(value)) return;
    seen.add(value);
    const option = document.createElement('option');
    option.value = value;
    option.textContent = outputOptionLabel(device, index);
    options.push(option);
  });

  if (!options.some((option) => option.value === currentOutputValue())) selectedOutputId = '';
  el.audioOutput.replaceChildren(...options);
  el.audioOutput.value = currentOutputValue();
  el.audioOutput.disabled = typeof el.monitorAudio.setSinkId !== 'function' || outputDevices.length === 0;
  if (typeof el.monitorAudio.setSinkId !== 'function') {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Default output (routing not supported in this browser)';
    el.audioOutput.replaceChildren(option);
    el.audioOutput.disabled = true;
  }
  el.refreshOutputs.disabled = typeof navigator.mediaDevices?.enumerateDevices !== 'function';
  const labelsHidden = outputDevices.length > 0 && outputDevices.some((device) => !device.label);
  el.outputsNote.hidden = !labelsHidden;
}

async function refreshAudioOutputs() {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') {
    outputDevices = [];
    renderAudioOutputs();
    render();
    return;
  }
  let devices = [];
  try {
    devices = await navigator.mediaDevices.enumerateDevices();
  } catch (error) {
    console.warn('Could not enumerate audio outputs:', error);
  }
  outputDevices = devices.filter((device) => device.kind === 'audiooutput');
  const ids = new Set(outputDevices.map((device) => normSinkId(device.deviceId)));

  if (hasStoredOutputPref && ids.has(normSinkId(selectedOutputId))) {
    selectedOutputId = normSinkId(selectedOutputId);
  } else if (!hasStoredOutputPref) {
    const virtual = getVirtualOutput();
    selectedOutputId = virtual ? normSinkId(virtual.deviceId) : '';
  } else {
    selectedOutputId = '';
  }
  appliedSinkId = null;
  renderAudioOutputs();
  render();
  applyAudioOutput();
}

async function unlockOutputNames() {
  if (!navigator.mediaDevices?.getUserMedia) {
    showToast('This browser cannot reveal output names.', 'error');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) track.stop();
    await refreshAudioOutputs();
    showToast('Output names unlocked.');
  } catch (error) {
    console.warn('Microphone permission for device names failed:', error);
    showToast('Microphone permission is needed to reveal speaker names.', 'error');
  }
}

function toggleAudioFromOutputChange() {
  selectedOutputId = normSinkId(el.audioOutput.value);
  hasStoredOutputPref = true;
  persistOutputPreference();
  appliedSinkId = null;
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  applyAudioOutput();
  render();
}

async function handleCallsRouteClick() {
  const virtual = getVirtualOutput();
  if (!virtual) {
    showToast('Install VB-CABLE first, then refresh the audio outputs.', 'error');
    return;
  }
  if (!audioAvailable()) {
    showToast('Connect your phone with its microphone first.', 'error');
    return;
  }
  const alreadyRouting = audioRouteWanted && isRoutingToVirtual();
  if (alreadyRouting) {
    await setAudioRoute(false);
    return;
  }
  selectedOutputId = normSinkId(virtual.deviceId);
  hasStoredOutputPref = true;
  persistOutputPreference();
  appliedSinkId = null;
  renderAudioOutputs();
  await setAudioRoute(true);
  showToast('Phone mic → CABLE Input. Pick “CABLE Output” in your call app.');
}

// ---------- Tab / dialog helpers ----------
function setTab(name) {
  if (!['pair', 'live', 'calls'].includes(name)) return;
  activeTab = name;
  for (const button of el.sideTabs) {
    const active = button.dataset.tab === name;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
  }
  for (const key of ['pair', 'live', 'calls']) {
    const panel = $(`#panel-${key}`);
    if (panel) panel.hidden = key !== name;
  }
}

function openDialog(dialog) {
  if (!dialog || dialog.open) return;
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

function closeDialog(dialog) {
  if (!dialog || !dialog.open) return;
  if (typeof dialog.close === 'function') dialog.close();
  else dialog.removeAttribute('open');
}

// ---------- UI renderers ----------
function cameraFacingWord() {
  switch (phoneState.cameraFacing) {
    case 'front': return 'Front';
    case 'back': return 'Rear';
    case 'external': return 'External';
    default: return 'Camera';
  }
}

function updateStatusUI(connecting) {
  const status = !phoneOnline ? 'waiting' : live ? 'live' : 'connecting';
  el.statusPill.dataset.state = status;
  el.statusText.textContent = status === 'live' ? 'Live on this PC' : status === 'connecting' ? 'Connecting…' : 'Waiting for phone';

  el.stage.classList.toggle('is-live', live);
  el.connectOverlay.hidden = live;
  el.connectingOverlay.hidden = !connecting;
  el.pausedOverlay.hidden = !(live && !phoneState.videoEnabled);
  el.stageTop.hidden = !live;
  el.stageToolbar.hidden = !live;

  el.connectFootText.textContent = phoneOnline ? 'Phone found. Starting the stream…' : 'Waiting for your phone to join…';

  el.liveBadge.dataset.state = phoneState.videoEnabled ? 'live' : 'paused';
  el.liveLabel.textContent = phoneState.videoEnabled ? 'LIVE' : 'PAUSED';

  el.connectingRetry.hidden = !(connecting && connectingTimedOut);
  if (connecting) {
    el.connectingTitle.textContent = connectingTimedOut ? SLOW_CONNECT_TITLE : DEFAULT_CONNECT_TITLE;
    el.connectingSub.textContent = connectingTimedOut ? SLOW_CONNECT_SUB : DEFAULT_CONNECT_SUB;
  } else {
    el.connectingTitle.textContent = DEFAULT_CONNECT_TITLE;
    el.connectingSub.textContent = DEFAULT_CONNECT_SUB;
  }
}

function updatePairUI() {
  const online = phoneOnline;
  el.pairStatus.classList.toggle('is-online', online);
  el.pairStatusText.textContent = online ? 'Phone connected' : 'Waiting for phone';
  el.pairBoxTitle.textContent = online ? (live ? 'Your phone is live' : 'Phone found — connecting') : "Point your phone's camera here";
  el.pairBoxSub.textContent = online
    ? 'Keep the LensLink page open on your phone. Scan again if you switch to another phone.'
    : "The link opens in your phone's browser. First visit needs a one-time certificate approval.";
  el.pairDesc.textContent = online
    ? 'Your phone is paired. Open this link on another phone to switch devices.'
    : 'Keep your phone and this PC on the same Wi-Fi network.';
}

function updateRemoteUI() {
  el.remoteFlip.disabled = !phoneOnline;
  el.remotePause.disabled = !phoneOnline;
  el.remoteMute.disabled = !phoneOnline || !phoneState.hasAudio;

  el.remotePause.classList.toggle('is-active', phoneOnline && !phoneState.videoEnabled);
  setIcon(el.remotePauseIcon, phoneState.videoEnabled ? 'pause' : 'play', 19);
  el.remotePauseLabel.textContent = phoneState.videoEnabled ? 'Pause video' : 'Resume video';

  el.remoteMute.classList.toggle('is-active', phoneOnline && phoneState.micMuted);
  setIcon(el.remoteMuteIcon, phoneState.micMuted ? 'micOff' : 'mic', 19);
  el.remoteMuteLabel.textContent = phoneState.micMuted ? 'Unmute mic' : 'Mute mic';

  if (!phoneOnline) {
    el.remoteSubtitle.textContent = 'Available once your phone is connected.';
  } else if (phoneInfo?.name) {
    el.remoteSubtitle.textContent = `Controlling ${phoneInfo.name} — or use the buttons on the phone itself.`;
  } else {
    el.remoteSubtitle.textContent = 'Or use the buttons on the phone itself.';
  }
}

function updateLivePanelUI(connecting) {
  const name = phoneInfo?.name || (phoneOnline ? 'Phone connected' : '—');
  el.deviceName.textContent = name;
  if (!phoneOnline) {
    el.livePanelTitle.textContent = 'No phone connected';
    el.livePanelSub.textContent = 'Connect your phone to see live stats.';
    el.deviceMeta.textContent = 'Waiting for a phone to join';
  } else {
    const metaParts = [phoneInfo?.platform, phoneInfo?.browser].filter(Boolean);
    el.deviceMeta.textContent = metaParts.length ? metaParts.join(' · ') : 'Identifying phone…';
    if (connecting) {
      el.livePanelTitle.textContent = 'Connecting…';
      el.livePanelSub.textContent = 'Waiting for video from your phone.';
    } else if (!phoneState.videoEnabled) {
      el.livePanelTitle.textContent = 'Video paused';
      el.livePanelSub.textContent = `${name} is connected, but video is paused on the phone.`;
    } else {
      el.livePanelTitle.textContent = 'Streaming live';
      el.livePanelSub.textContent = `${name} is sending live video to this PC.`;
    }
  }

  el.liveTabDot.hidden = !phoneOnline;
  el.liveTabDot.classList.toggle('is-connecting', phoneOnline && !live);
  el.retryStream.disabled = !phoneOnline;
}

function updateLiveStatsUI() {
  const width = currentStats.width || (live ? el.remoteVideo.videoWidth : 0) || phoneState.width || 0;
  const height = currentStats.height || (live ? el.remoteVideo.videoHeight : 0) || phoneState.height || 0;
  const fps = live ? currentStats.fps || Math.round(phoneState.fps || 0) : 0;
  const kbps = live ? currentStats.kbps || phoneState.bitrateKbps || 0 : 0;
  const rtt = currentStats.rtt || phoneState.rttMs || 0;
  const shortSide = width && height ? Math.min(width, height) : 0;
  let qualityLabel = phoneState.quality || '720p';
  if (shortSide > 0) {
    if (shortSide >= 1080) qualityLabel = '1080p';
    else if (shortSide >= 720) qualityLabel = '720p';
    else if (shortSide >= 480) qualityLabel = '480p';
    else qualityLabel = `${shortSide}p`;
  }

  el.chipQuality.textContent = live ? qualityLabel : '—';
  el.chipFps.textContent = live ? `${fps || '—'} fps` : '— fps';
  el.chipLatency.textContent = rtt ? `RTT ${rtt} ms` : 'RTT —';

  el.statResolution.textContent = width && height ? `${width} × ${height}` : '—';
  el.statFps.textContent = live ? `${fps || '—'} fps` : '—';
  el.statBitrate.textContent = live ? formatBitrate(kbps) : '—';
  el.statRtt.textContent = rtt ? `${rtt} ms` : '—';
  const zoom = Number(phoneState.zoom) || 0;
  el.statCamera.textContent = phoneOnline ? `${cameraFacingWord()}${zoom > 1.05 ? ` · ${zoom.toFixed(1)}×` : ''}` : '—';
  const transport = currentStats.transport !== 'unknown' ? currentStats.transport : phoneState.transport;
  el.statTransport.textContent = live ? (transport === 'relay' ? 'Relay' : transport === 'direct' ? 'Direct · LAN' : 'Local P2P') : '—';

  let level = 0;
  let signalText = 'Waiting for signal';
  if (live) {
    let score = 4;
    if (fps && fps < 24) score -= 1;
    if (fps && fps < 15) score -= 1;
    if (rtt > 180) score -= 1;
    if (currentStats.lossPct > 3) score -= 1;
    level = Math.max(1, Math.min(4, score));
    signalText = level >= 4 ? 'Excellent connection' : level === 3 ? 'Good connection' : level === 2 ? 'Fair — move closer to Wi-Fi' : 'Weak — check Wi-Fi';
  } else if (phoneOnline) {
    level = 1;
    signalText = 'Connecting video…';
  }
  el.signalBars.dataset.level = String(level);
  el.signalLabel.textContent = signalText;
}

function updateOutputsUI() {
  el.outputsCount.textContent = String(receivers.length);
  el.outputsList.replaceChildren();
  let hostSeen = false;
  for (const receiver of receivers) {
    const row = document.createElement('li');
    const name = document.createElement('span');
    const badge = document.createElement('span');
    badge.className = 'pill pill-muted';
    if (receiver.kind === 'obs') {
      name.textContent = 'OBS clean feed';
      badge.textContent = 'Clean feed';
    } else if (receiver.id === receiverId) {
      name.textContent = 'This dashboard';
      badge.textContent = 'This window';
      hostSeen = true;
    } else if (!hostSeen) {
      name.textContent = 'Dashboard';
      badge.textContent = 'Dashboard';
      hostSeen = true;
    } else {
      name.textContent = 'Extra dashboard tab';
      badge.textContent = 'Dashboard';
    }
    row.append(name, badge);
    el.outputsList.append(row);
  }
  if (!receivers.length) {
    const row = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = 'Reconnecting to LensLink…';
    row.append(name);
    el.outputsList.append(row);
  }
}

function updateAudioUI() {
  const available = audioAvailable();
  const routing = audioRouteWanted && available;

  el.audioSwitch.disabled = !available;
  el.audioSwitch.setAttribute('aria-checked', String(routing));
  el.audioSwitch.title = available ? (routing ? 'Stop routing phone audio' : 'Route phone microphone audio') : 'Connect a phone with a microphone first';

  el.audioToggleBtn.disabled = !available;
  el.audioToggleBtn.setAttribute('aria-pressed', String(routing));
  setIcon(el.audioToggleIcon, routing ? 'volume' : 'volumeOff', 17);
  el.audioToggleLabel.textContent = routing ? 'On' : 'Off';

  if (!phoneOnline) {
    el.audioRouteStatus.textContent = 'Connect your phone to route its mic.';
  } else if (!phoneState.hasAudio) {
    el.audioRouteStatus.textContent = 'Phone connected without a microphone.';
  } else if (!audioTrack) {
    el.audioRouteStatus.textContent = 'Waiting for the phone microphone…';
  } else if (routing) {
    if (isRoutingToVirtual()) {
      el.audioRouteStatus.textContent = 'Virtual mic live → pick “CABLE Output” in your call app.';
    } else {
      el.audioRouteStatus.textContent = `Playing on “${outputLabelFor(selectedOutputId)}”.`;
    }
  } else if (phoneState.micMuted) {
    el.audioRouteStatus.textContent = 'Mic is muted on the phone. Routing is off.';
  } else {
    el.audioRouteStatus.textContent = 'Mic ready. Routing is off.';
  }

  if (typeof el.monitorAudio.setSinkId !== 'function') {
    el.audioOutput.disabled = true;
  }
}

function updateCallsUI() {
  const virtual = getVirtualOutput();
  const obsConnected = receivers.some((receiver) => receiver.kind === 'obs');

  el.obsCheck.textContent = obsConnected ? 'Clean feed connected' : 'Waiting for OBS';
  el.obsCheck.classList.toggle('is-ok', obsConnected);

  const labelsHidden = outputDevices.length > 0 && outputDevices.some((device) => !device.label);
  el.cableCheck.textContent = virtual ? 'CABLE Input found' : labelsHidden ? 'Reveal output names' : 'Not detected';
  el.cableCheck.classList.toggle('is-ok', Boolean(virtual));

  const available = audioAvailable();
  const routingCable = audioRouteWanted && Boolean(virtual) && isRoutingToVirtual() && available;
  el.callsRouteLabel.textContent = routingCable ? 'Stop CABLE Input routing' : 'Route audio to CABLE Input';
  el.callsRouteAudio.disabled = !virtual || !available;
  el.callsRouteAudio.className = `btn btn-full ${routingCable ? 'btn-dark' : virtual && available ? 'btn-lime' : 'btn-soft'}`;
  el.callsRouteAudio.title = !virtual
    ? labelsHidden
      ? 'Press “Show output names” in the Phone microphone card first'
      : 'Install VB-CABLE, then refresh audio outputs'
    : !available
      ? 'Connect your phone with its microphone first'
      : routingCable
        ? 'Stop sending audio to CABLE Input'
        : 'Send LensLink audio to CABLE Input';
}

function updateRecordUI() {
  el.recordBtn.disabled = !live && !isRecording;
  el.recordBtn.classList.toggle('is-recording', isRecording);
  el.recordBtn.setAttribute('aria-pressed', String(isRecording));
  setIcon(el.recordBtnIcon, isRecording ? 'stop' : 'record', 17);
  el.recordLabel.textContent = isRecording && recordingSession ? formatClock(Date.now() - recordingSession.startedAt) : 'Record';
  el.recordBtn.title = isRecording ? 'Stop recording' : 'Record video and audio';
}

function clearConnectingTimer() {
  if (connectingTimer) {
    clearTimeout(connectingTimer);
    connectingTimer = null;
  }
}

function armConnectingTimer() {
  clearConnectingTimer();
  connectingTimer = setTimeout(() => {
    connectingTimer = null;
    if (!phoneOnline || live) return;
    connectingTimedOut = true;
    render();
  }, 6000);
}

function render() {
  const connecting = phoneOnline && !live;
  if (!connecting) {
    connectingTimedOut = false;
    clearConnectingTimer();
  } else if (!connectingTimer && !connectingTimedOut) {
    armConnectingTimer();
  }

  if (live && !hasAutoSwitchedTab && activeTab === 'pair') {
    hasAutoSwitchedTab = true;
    setTab('live');
  }

  updateStatusUI(connecting);
  updatePairUI();
  updateRemoteUI();
  updateLivePanelUI(connecting);
  updateLiveStatsUI();
  updateOutputsUI();
  updateAudioUI();
  updateCallsUI();
  updateRecordUI();
  renderRecordingsList();
}

// ---------- User actions ----------
async function handleRetryStream() {
  if (!phoneOnline) return;
  connectingTimedOut = false;
  clearConnectingTimer();
  lastRestartAt = Date.now();
  sendWs({ type: 'control', action: 'restart-stream' });
  render();
  showToast('Asking your phone to restart the stream…');
}

function sendRemoteControl(action, value) {
  if (!phoneOnline) return;
  const message = { type: 'control', action };
  if (value !== undefined) message.value = value;
  sendWs(message);
}

function toggleMirror() {
  mirrorPreview = !mirrorPreview;
  el.remoteVideo.classList.toggle('is-mirrored', mirrorPreview);
  el.mirrorBtn.setAttribute('aria-pressed', String(mirrorPreview));
}

function toggleFill() {
  fillFrame = !fillFrame;
  el.stage.classList.toggle('is-fill', fillFrame);
  el.fitBtn.setAttribute('aria-pressed', String(fillFrame));
  el.fitLabel.textContent = fillFrame ? 'Fit frame' : 'Fill frame';
  el.fitBtn.title = fillFrame ? 'Fit the video inside the frame' : 'Fill the frame instead of fitting inside it';
}

function setFullscreenIcon() {
  const active = document.fullscreenElement === el.stageCard;
  setIcon(el.fullscreenIcon, active ? 'minimize' : 'maximize', 17);
  el.fullscreenBtn.title = active ? 'Exit fullscreen' : 'Fullscreen';
  el.fullscreenBtn.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Fullscreen');
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await el.stageCard.requestFullscreen();
  } catch (error) {
    console.warn('Fullscreen not available:', error);
    showToast('Fullscreen is not available here.', 'error');
  }
}

function bindEvents() {
  // Copy buttons
  el.copyPhoneUrl.addEventListener('click', () => copyText(session?.phoneUrl || el.phoneUrl.textContent, 'Pairing link copied.'));
  el.copyObsUrl.addEventListener('click', () => copyText(session?.receiveUrl || el.obsUrl.textContent, 'OBS clean-feed URL copied.'));

  // Tabs
  for (const button of el.sideTabs) {
    button.addEventListener('click', () => setTab(button.dataset.tab));
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      const order = ['pair', 'live', 'calls'];
      const current = order.indexOf(button.dataset.tab);
      const next = order[(current + (event.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length];
      setTab(next);
      const nextButton = el.sideTabs.find((tab) => tab.dataset.tab === next);
      nextButton?.focus();
    });
  }

  // Dialogs
  el.openHelp.addEventListener('click', () => openDialog(el.helpDialog));
  el.openRecordings.addEventListener('click', () => openDialog(el.recordingsDialog));
  for (const dialog of [el.helpDialog, el.recordingsDialog]) {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeDialog(dialog);
    });
  }
  $$('[data-close-dialog]').forEach((button) => {
    button.addEventListener('click', () => closeDialog($(`#${button.dataset.closeDialog}`)));
  });
  $$('[data-goto-tab]').forEach((button) => {
    button.addEventListener('click', () => {
      closeDialog(el.helpDialog);
      setTab(button.dataset.gotoTab);
    });
  });

  // Audio
  el.audioSwitch.addEventListener('click', toggleAudioRoute);
  el.audioToggleBtn.addEventListener('click', toggleAudioRoute);
  el.audioOutput.addEventListener('change', toggleAudioFromOutputChange);
  el.refreshOutputs.addEventListener('click', async () => {
    await refreshAudioOutputs();
    showToast('Audio outputs refreshed.');
  });
  el.unlockOutputs.addEventListener('click', unlockOutputNames);
  el.audioHintLink.addEventListener('click', () => setTab('calls'));
  el.callsRouteAudio.addEventListener('click', handleCallsRouteClick);

  // Remote phone controls
  el.remoteFlip.addEventListener('click', () => sendRemoteControl('flip-camera'));
  el.remotePause.addEventListener('click', () => sendRemoteControl('set-video-enabled', !phoneState.videoEnabled));
  el.resumeVideoBtn.addEventListener('click', () => sendRemoteControl('set-video-enabled', true));
  el.remoteMute.addEventListener('click', () => sendRemoteControl('set-mic-muted', !phoneState.micMuted));

  // Stage toolbar
  el.recordBtn.addEventListener('click', toggleRecording);
  el.snapshotBtn.addEventListener('click', takeSnapshot);
  el.mirrorBtn.addEventListener('click', toggleMirror);
  el.fitBtn.addEventListener('click', toggleFill);
  el.fullscreenBtn.addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', setFullscreenIcon);

  // Retry buttons
  el.retryStream.addEventListener('click', handleRetryStream);
  el.connectingRetry.addEventListener('click', handleRetryStream);

  // Remote video events
  el.remoteVideo.addEventListener('loadedmetadata', markLiveIfReady);
  el.remoteVideo.addEventListener('playing', markLiveIfReady);
  el.remoteVideo.addEventListener('resize', () => {
    markLiveIfReady();
    updateLiveStatsUI();
  });

  // Resume the WebAudio meter on any pointer gesture (without unmuting output).
  document.addEventListener('pointerdown', () => {
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  }, { capture: true, passive: true });

  // Device changes
  if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === 'function') {
    navigator.mediaDevices.addEventListener('devicechange', () => {
      refreshAudioOutputs().catch(() => {});
    });
  }

  // Page teardown
  window.addEventListener('beforeunload', () => {
    wsClosedByPage = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (recordingSession) {
      try {
        recordingSession.rec.stop();
      } catch {
        // Ignore.
      }
    }
    try {
      ws?.close();
    } catch {
      // Ignore.
    }
  });
}

// ---------- Boot ----------
async function init() {
  bindEvents();
  loadOutputPreference();
  render();
  refreshSession().catch((error) => {
    console.error('Could not load session info:', error);
    el.phoneUrl.textContent = 'Server unavailable';
    el.qrNetworkLabel.textContent = 'Waiting for the local server';
    showToast('Could not reach the LensLink server. Is the terminal window still running?', 'error');
  });
  refreshAudioOutputs()
    .then(() => {
      // Some systems enumerate audio endpoints a moment after the page opens.
      if (!outputDevices.length) {
        for (const delay of [500, 1500, 3000]) {
          setTimeout(() => {
            if (!outputDevices.length) refreshAudioOutputs().catch(() => {});
          }, delay);
        }
      }
    })
    .catch((error) => console.warn('Audio outputs unavailable:', error));
  connectSocket();
}

init();
