import crypto from 'node:crypto';

const MAX_RECEIVERS = 6;
const MAX_SDP_LENGTH = 60_000;
const QUALITIES = new Set(['480p', '720p', '1080p']);
const FACINGS = new Set(['front', 'back', 'external', 'unknown']);
const TRANSPORTS = new Set(['direct', 'relay', 'unknown']);
const HOST_ACTIONS = new Set(['flip-camera', 'set-mic-muted', 'set-video-enabled', 'set-quality', 'restart-stream']);

function text(value, maxLength) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function numberInRange(value, min, max, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function integerInRange(value, min, max, fallback = 0) {
  return Math.round(numberInRange(value, min, max, fallback));
}

function boolean(value) {
  return value === true;
}

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

export function sanitizePhoneInfo(raw) {
  const src = plainObject(raw) || {};
  return {
    name: text(src.name, 60) || 'Phone',
    platform: text(src.platform, 60),
    browser: text(src.browser, 80),
  };
}

export function sanitizePhoneState(raw) {
  const src = plainObject(raw) || {};
  const zoom = Number.isFinite(Number(src.zoom)) ? numberInRange(src.zoom, 1, 20, 1) : null;
  return {
    streaming: boolean(src.streaming),
    cameraLabel: text(src.cameraLabel, 80),
    cameraFacing: FACINGS.has(src.cameraFacing) ? src.cameraFacing : 'unknown',
    micLabel: text(src.micLabel, 80),
    micMuted: boolean(src.micMuted),
    videoEnabled: src.videoEnabled !== false,
    quality: QUALITIES.has(src.quality) ? src.quality : '720p',
    torch: boolean(src.torch),
    hasTorch: boolean(src.hasTorch),
    hasZoom: boolean(src.hasZoom),
    zoom,
    hasAudio: src.hasAudio !== false,
    peersConnected: integerInRange(src.peersConnected, 0, 32, 0),
    peersTotal: integerInRange(src.peersTotal, 0, 32, 0),
    bitrateKbps: integerInRange(src.bitrateKbps, 0, 1_000_000, 0),
    fps: Math.round(numberInRange(src.fps, 0, 240, 0) * 10) / 10,
    width: integerInRange(src.width, 0, 16_384, 0),
    height: integerInRange(src.height, 0, 16_384, 0),
    rttMs: integerInRange(src.rttMs, 0, 60_000, 0),
    transport: TRANSPORTS.has(src.transport) ? src.transport : 'unknown',
    since: integerInRange(src.since, 0, 9_999_999_999_999, 0),
    wakeLock: boolean(src.wakeLock),
  };
}

export function sanitizeSignal(raw, allowedKinds) {
  const src = plainObject(raw);
  if (!src || !allowedKinds.includes(src.kind)) return null;
  const pcId = text(src.pcId, 64);
  if (!pcId) return null;

  if (src.kind === 'offer' || src.kind === 'answer') {
    // Preserve SDP byte-for-byte: browsers require the trailing CRLF on the last line.
    if (typeof src.sdp !== 'string' || src.sdp.length > MAX_SDP_LENGTH || !src.sdp.trim()) return null;
    return { kind: src.kind, sdp: src.sdp, pcId };
  }

  // kind === 'candidate'
  if (src.candidate === null || src.candidate === undefined) {
    return { kind: 'candidate', candidate: null, pcId };
  }
  const candidate = plainObject(src.candidate);
  if (!candidate) return null;
  const candidateLine = text(candidate.candidate, 2_000);
  if (!candidateLine) return null;
  const sdpMLineIndex = Number.isInteger(candidate.sdpMLineIndex) ? candidate.sdpMLineIndex : null;
  return {
    kind: 'candidate',
    candidate: {
      candidate: candidateLine,
      sdpMid: candidate.sdpMid === null || candidate.sdpMid === undefined ? null : text(String(candidate.sdpMid), 64),
      sdpMLineIndex,
      usernameFragment:
        candidate.usernameFragment === null || candidate.usernameFragment === undefined
          ? null
          : text(String(candidate.usernameFragment), 256),
    },
    pcId,
  };
}

export function sanitizeControl(raw) {
  const src = plainObject(raw);
  if (!src || !HOST_ACTIONS.has(src.action)) return null;
  const control = { action: src.action };
  if (src.action === 'set-mic-muted' || src.action === 'set-video-enabled') {
    if (typeof src.value !== 'boolean') return null;
    control.value = src.value;
  } else if (src.action === 'set-quality') {
    if (!QUALITIES.has(src.value)) return null;
    control.value = src.value;
  }
  return control;
}

function parseMessage(data) {
  try {
    const value = JSON.parse(Buffer.isBuffer(data) ? data.toString('utf8') : String(data));
    return plainObject(value);
  } catch {
    return null;
  }
}

/**
 * Signaling hub. Phones are the only senders; every connected receiver
 * (dashboard or clean OBS feed) gets its own WebRTC peer connection.
 */
export class Hub {
  constructor({ iceServers = [], maxReceivers = MAX_RECEIVERS, log = () => {} } = {}) {
    this.iceServers = Array.isArray(iceServers) ? iceServers : [];
    this.maxReceivers = maxReceivers;
    this.log = log;
    this.phone = null;
    this.receivers = new Map();
  }

  send(ws, message) {
    if (!ws || ws.readyState !== 1) return;
    try {
      ws.send(JSON.stringify(message));
    } catch (error) {
      this.log(`send failed: ${error.message}`);
    }
  }

  receiverList() {
    return [...this.receivers.values()].map(({ id, kind }) => ({ id, kind }));
  }

  broadcastToReceivers(message, { exceptId = null } = {}) {
    for (const receiver of this.receivers.values()) {
      if (receiver.id === exceptId) continue;
      this.send(receiver.ws, message);
    }
  }

  broadcastReceivers() {
    const receivers = this.receiverList();
    this.broadcastToReceivers({ type: 'receivers', receivers });
  }

  /** Phone connects (or replaces a stale phone connection). */
  attachPhone(ws, meta = {}) {
    const previous = this.phone;
    const id = `phone-${crypto.randomUUID().slice(0, 8)}`;
    this.phone = { id, ws, info: null, state: null, meta };
    this.log(`phone connected (${meta.remoteAddress || 'unknown'})`);

    if (previous) {
      this.log('replacing existing phone connection');
      try {
        previous.ws.close(4001, 'Replaced by another phone connection');
      } catch {
        // Already closed.
      }
    }

    this.send(ws, {
      type: 'welcome',
      role: 'phone',
      phoneId: id,
      receivers: this.receiverList(),
      iceServers: this.iceServers,
    });

    this.broadcastToReceivers({
      type: 'phone-status',
      online: true,
      info: null,
      state: null,
      receivers: this.receiverList(),
    });

    ws.on('message', (data) => {
      if (this.phone?.ws !== ws) return;
      this.onPhoneMessage(parseMessage(data));
    });

    ws.on('close', () => {
      if (this.phone?.ws !== ws) return;
      this.log('phone disconnected');
      this.phone = null;
      this.broadcastToReceivers({
        type: 'phone-status',
        online: false,
        info: null,
        state: null,
        receivers: this.receiverList(),
      });
    });
  }

  onPhoneMessage(message) {
    if (!message || typeof message.type !== 'string') return;

    switch (message.type) {
      case 'phone-hello': {
        const info = sanitizePhoneInfo(message.info);
        if (!this.phone) return;
        this.phone.info = info;
        this.broadcastToReceivers({ type: 'phone-info', info });
        break;
      }
      case 'phone-state': {
        const state = sanitizePhoneState(message.state);
        if (!this.phone) return;
        this.phone.state = state;
        this.broadcastToReceivers({ type: 'phone-state', state });
        break;
      }
      case 'signal': {
        const receiver = this.receivers.get(message.to);
        if (!receiver) return;
        const signal = sanitizeSignal(message.data, ['offer', 'answer', 'candidate']);
        if (!signal) return;
        this.send(receiver.ws, { type: 'signal', from: 'phone', data: signal });
        break;
      }
      default:
        break;
    }
  }

  /** A dashboard (kind "host") or clean OBS feed (kind "obs") connects. */
  attachReceiver(ws, kind = 'host', meta = {}) {
    if (kind !== 'host' && kind !== 'obs') {
      this.send(ws, { type: 'error', code: 'bad-role', message: 'Unknown receiver kind.' });
      ws.close(4000, 'Unknown receiver kind');
      return null;
    }
    if (this.receivers.size >= this.maxReceivers) {
      this.send(ws, { type: 'error', code: 'too-many-receivers', message: 'Too many receiver windows are open.' });
      ws.close(4029, 'Too many receivers');
      return null;
    }

    const id = `${kind}-${crypto.randomUUID().slice(0, 8)}`;
    const receiver = { id, kind, ws, meta };
    this.receivers.set(id, receiver);
    this.log(`receiver connected: ${id} (${meta.remoteAddress || 'unknown'})`);

    this.send(ws, {
      type: 'welcome',
      role: 'receiver',
      receiverId: id,
      phoneOnline: Boolean(this.phone),
      phoneInfo: this.phone?.info || null,
      phoneState: this.phone?.state || null,
      receivers: this.receiverList(),
      iceServers: this.iceServers,
    });

    this.broadcastToReceivers({ type: 'receivers', receivers: this.receiverList() }, { exceptId: id });
    if (this.phone) {
      this.send(this.phone.ws, { type: 'receiver-joined', receiver: { id, kind } });
    }

    ws.on('message', (data) => this.onReceiverMessage(receiver, parseMessage(data)));
    ws.on('close', () => this.removeReceiver(id));
    return receiver;
  }

  removeReceiver(id) {
    const receiver = this.receivers.get(id);
    if (!receiver) return;
    this.receivers.delete(id);
    this.log(`receiver disconnected: ${id}`);
    this.broadcastReceivers();
    if (this.phone) this.send(this.phone.ws, { type: 'receiver-left', receiverId: id });
  }

  onReceiverMessage(receiver, message) {
    if (!message || typeof message.type !== 'string') return;
    if (this.receivers.get(receiver.id) !== receiver) return;

    switch (message.type) {
      case 'signal': {
        if (!this.phone) return;
        const signal = sanitizeSignal(message.data, ['answer', 'candidate']);
        if (!signal) return;
        this.send(this.phone.ws, { type: 'signal', from: receiver.id, data: signal });
        break;
      }
      case 'control': {
        if (receiver.kind !== 'host' || !this.phone) return;
        const control = sanitizeControl(message);
        if (!control) return;
        this.send(this.phone.ws, { type: 'control', ...control });
        break;
      }
      default:
        break;
    }
  }

  close() {
    if (this.phone) {
      try {
        this.phone.ws.close(1001, 'Server shutting down');
      } catch {
        // Ignore.
      }
    }
    for (const receiver of this.receivers.values()) {
      try {
        receiver.ws.close(1001, 'Server shutting down');
      } catch {
        // Ignore.
      }
    }
    this.phone = null;
    this.receivers.clear();
  }
}
