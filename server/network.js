import os from 'node:os';

const VIRTUAL_NAME_RE =
  /(vethernet|hyper-v|wsl|docker|vmware|virtualbox|vbox|loopback|tailscale|zerotier|wireguard|tap|tun\d|bluetooth|npcap|clash|mihomo|sing-box|utun|meta)/i;

const PREFERRED_NAME_RE = /(wi-?fi|wlan|wireless|ethernet|eth\d|en\d|以太网|无线|本地连接)/i;

function isPrivateIPv4(address) {
  const [a, b] = address.split('.').map(Number);
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isCarrierGradeNat(address) {
  const [a, b] = address.split('.').map(Number);
  return a === 100 && b >= 64 && b <= 127;
}

/**
 * Returns external IPv4 interfaces, best candidate for phone pairing first.
 * Virtual adapters (VPNs, Hyper-V, Docker, ...) are kept as fallbacks but ranked last.
 */
export function listLanAddresses(interfaces = os.networkInterfaces()) {
  const results = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries || []) {
      if (entry.internal) continue;
      const family = typeof entry.family === 'string' ? entry.family : entry.family === 4 ? 'IPv4' : 'IPv6';
      if (family !== 'IPv4' && family !== 4) continue;
      const address = entry.address;
      if (!address || address.startsWith('169.254.')) continue;

      const virtual = VIRTUAL_NAME_RE.test(name);
      const preferred = PREFERRED_NAME_RE.test(name);
      const cgnat = isCarrierGradeNat(address);
      let score = 0;
      if (virtual) score -= 100;
      if (preferred) score += 30;
      if (isPrivateIPv4(address)) score += 20;
      else if (cgnat) score -= 40;
      else score += 5;
      if (address.startsWith('192.168.')) score += 2;

      results.push({
        address,
        name,
        netmask: entry.netmask || '',
        mac: entry.mac || '',
        cidr: entry.cidr || '',
        virtual,
        private: isPrivateIPv4(address),
        score,
      });
    }
  }
  return results.sort((a, b) => b.score - a.score || a.address.localeCompare(b.address, undefined, { numeric: true }));
}

export function formatNetworkName(name) {
  if (!name) return 'Local network';
  if (/^wi-?fi$|^wlan/i.test(name)) return 'Wi-Fi';
  return name;
}
