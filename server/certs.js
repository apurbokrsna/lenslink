import fs from 'node:fs';
import path from 'node:path';
import selfsigned from 'selfsigned';

/**
 * Creates (or reuses) a self-signed certificate that covers every LAN IP.
 * Phones need HTTPS for camera/microphone access; they accept this certificate
 * once via the browser's "Advanced -> Proceed" warning.
 */
export async function ensureCertificate(dataDir, ips, hostname = 'lenslink.local') {
  const dir = path.join(dataDir, 'certs');
  const keyFile = path.join(dir, 'key.pem');
  const certFile = path.join(dir, 'cert.pem');
  const metaFile = path.join(dir, 'meta.json');

  const wantedIps = [...new Set(['127.0.0.1', ...ips])].sort();
  const safeHostname = /^[A-Za-z0-9.-]+$/.test(hostname) && hostname !== 'localhost' ? hostname : null;

  try {
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    const key = fs.readFileSync(keyFile, 'utf8');
    const cert = fs.readFileSync(certFile, 'utf8');
    const sameIps = Array.isArray(meta.ips) && JSON.stringify(meta.ips) === JSON.stringify(wantedIps);
    const sameHost = (meta.hostname || null) === safeHostname;
    const notExpired = Number.isFinite(Date.parse(meta.notAfter)) && Date.parse(meta.notAfter) > Date.now() + 7 * 86_400_000;
    if (sameIps && sameHost && notExpired && key.includes('PRIVATE KEY') && cert.includes('BEGIN CERTIFICATE')) {
      return { key, cert, regenerated: false };
    }
  } catch {
    // No usable cached certificate.
  }

  const altNames = [{ type: 2, value: 'localhost' }];
  if (safeHostname) altNames.push({ type: 2, value: safeHostname });
  for (const ip of wantedIps) altNames.push({ type: 7, ip });
  altNames.push({ type: 7, ip: '::1' });

  const notBeforeDate = new Date(Date.now() - 5 * 60_000);
  const notAfterDate = new Date(notBeforeDate.getTime() + 397 * 86_400_000);

  const pems = await selfsigned.generate([{ name: 'commonName', value: 'LensLink Local' }], {
    keyType: 'rsa',
    keySize: 2048,
    algorithm: 'sha256',
    notBeforeDate,
    notAfterDate,
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames },
    ],
  });

  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(keyFile, pems.private, { mode: 0o600 });
  fs.writeFileSync(certFile, pems.cert);
  fs.writeFileSync(
    metaFile,
    JSON.stringify(
      { ips: wantedIps, hostname: safeHostname, createdAt: new Date().toISOString(), notAfter: notAfterDate.toISOString() },
      null,
      2,
    ) + '\n',
  );

  return { key: pems.private, cert: pems.cert, regenerated: true };
}
