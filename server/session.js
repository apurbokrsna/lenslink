import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

export function isValidToken(token) {
  return typeof token === 'string' && TOKEN_RE.test(token);
}

/**
 * Stable pairing token. It survives restarts so an OBS Browser Source or a
 * phone home-screen shortcut keeps working. Override with LENS_TOKEN.
 */
export function loadOrCreateToken(dataDir) {
  const fromEnv = process.env.LENS_TOKEN;
  if (fromEnv !== undefined) {
    if (!isValidToken(fromEnv)) {
      throw new Error('LENS_TOKEN must be 16–128 characters of A–Z, a–z, 0–9, "-" or "_".');
    }
    return fromEnv;
  }

  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'session.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (isValidToken(parsed.token)) return parsed.token;
  } catch {
    // Missing or unreadable session file: create a fresh one below.
  }

  const token = crypto.randomBytes(18).toString('base64url');
  fs.writeFileSync(file, JSON.stringify({ token, createdAt: new Date().toISOString() }, null, 2) + '\n', {
    mode: 0o600,
  });
  return token;
}

export function tokensMatch(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}
