// Clean, chrome-free receiver for OBS Browser Source (or any capture tool).
// It answers the phone's WebRTC offers and shows nothing but video on black.
const video = document.getElementById('view');

let ws = null;
let wsClosedByPage = false;
let reconnectTimer = null;
let reconnectDelay = 500;
let iceServers = [];
let phoneOnline = false;
let pc = null;
let currentPcId = null;
let remoteStream = null;
let videoTrack = null;
let live = false;
let pendingCandidates = new Map();
let offerSeq = 0;

function setLive(value) {
  live = Boolean(value);
  document.body.classList.toggle('is-live', live);
  if (live) {
    video.play().catch(() => {});
  }
}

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

function closePeer() {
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
  video.srcObject = null;
  setLive(false);
}

function createPeer(pcId) {
  currentPcId = pcId;
  if (!pendingCandidates.has(pcId)) pendingCandidates.set(pcId, []);
  const myPc = new RTCPeerConnection({ iceServers, bundlePolicy: 'max-bundle' });
  pc = myPc;

  remoteStream = new MediaStream();
  video.srcObject = remoteStream;
  video.play().catch(() => {});

  myPc.onicecandidate = (event) => {
    if (pc !== myPc) return;
    sendSignal({
      kind: 'candidate',
      pcId,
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

  myPc.ontrack = (event) => {
    if (pc !== myPc) return;
    const track = event.track;
    if (remoteStream && !remoteStream.getTracks().includes(track)) remoteStream.addTrack(track);
    if (track.kind === 'video') {
      videoTrack = track;
      track.onunmute = () => {
        if (videoTrack === track) checkLive();
      };
      track.onmute = () => {
        if (videoTrack === track) setLive(false);
      };
      track.onended = () => {
        if (videoTrack === track) setLive(false);
      };
      checkLive();
    }
  };

  myPc.onconnectionstatechange = () => {
    if (pc !== myPc) return;
    if (myPc.connectionState === 'failed' || myPc.connectionState === 'closed') setLive(false);
  };
}

function checkLive() {
  if (!videoTrack || videoTrack.muted || videoTrack.readyState !== 'live') return;
  if (video.videoWidth === 0 || video.videoHeight === 0) return;
  if (pc && pc.connectionState === 'failed') return;
  setLive(true);
}

async function flushCandidates(pcId) {
  const queue = pendingCandidates.get(pcId);
  if (!queue || !pc) return;
  pendingCandidates.set(pcId, []);
  for (const candidate of queue) {
    try {
      await pc.addIceCandidate(candidate);
    } catch (error) {
      console.warn('Could not add queued candidate:', error);
    }
  }
}

async function handleOffer(data) {
  if (!data || data.kind !== 'offer' || typeof data.sdp !== 'string' || !data.pcId) return;
  const incomingPcId = data.pcId;
  const seq = ++offerSeq;
  try {
    if (!pc || currentPcId !== incomingPcId) {
      closePeer();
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
    console.warn('Clean feed negotiation failed:', error);
    setLive(false);
  }
}

async function handleCandidate(data) {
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

function handleMessage(message) {
  switch (message.type) {
    case 'welcome': {
      iceServers = Array.isArray(message.iceServers) ? message.iceServers : [];
      phoneOnline = Boolean(message.phoneOnline);
      offerSeq += 1;
      closePeer();
      break;
    }
    case 'phone-status': {
      phoneOnline = Boolean(message.online);
      offerSeq += 1;
      closePeer();
      break;
    }
    case 'signal': {
      if (message.from !== 'phone' || !message.data) return;
      if (message.data.kind === 'offer') handleOffer(message.data);
      else if (message.data.kind === 'candidate') handleCandidate(message.data);
      break;
    }
    default:
      break;
  }
}

function scheduleReconnect() {
  if (wsClosedByPage || reconnectTimer) return;
  const delay = reconnectDelay;
  reconnectDelay = Math.min(4000, Math.round(reconnectDelay * 1.6));
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, delay);
}

function connect() {
  if (wsClosedByPage) return;
  let socket;
  try {
    socket = new WebSocket(`ws://${location.host}/ws?role=receiver&kind=obs`);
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
    if (message && typeof message.type === 'string') handleMessage(message);
  };

  socket.onclose = () => {
    if (ws !== socket) return;
    ws = null;
    if (wsClosedByPage) return;
    offerSeq += 1;
    phoneOnline = false;
    closePeer();
    scheduleReconnect();
  };

  socket.onerror = () => {};
}

// If a candidate resolution or device wake-up happens late, re-check playback.
video.addEventListener('loadedmetadata', () => {
  if (phoneOnline) checkLive();
});
video.addEventListener('resize', checkLive);
video.addEventListener('playing', checkLive);
video.addEventListener('canplay', checkLive);

window.addEventListener('beforeunload', () => {
  wsClosedByPage = true;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  try {
    ws?.close();
  } catch {
    // Ignore.
  }
});

connect();
