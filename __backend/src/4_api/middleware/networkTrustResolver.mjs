import { isIP } from 'node:net';

// Canonicalize mapped IPv4 before matching, including hexadecimal ::ffff forms.
function address(ip) {
  if (typeof ip !== 'string' || ip.includes('%')) return null;
  const family = isIP(ip);
  if (family === 4) return { bits: 32, value: ip.split('.').reduce((n, octet) => n * 256n + BigInt(octet), 0n) };
  if (family !== 6) return null;
  const canonical = new URL('http://[' + ip + ']').hostname.slice(1, -1);
  const [left, right] = canonical.split('::');
  const start = left ? left.split(':') : [];
  const end = right ? right.split(':') : [];
  const words = [...start, ...Array(8 - start.length - end.length).fill('0'), ...end];
  const value = words.reduce((n, word) => (n << 16n) + BigInt('0x' + word), 0n);
  if ((value >> 32n) === 0xffffn) return { bits: 32, value: value & 0xffffffffn };
  return { bits: 128, value };
}

function range(cidr) {
  const match = typeof cidr === 'string' && /^([^/]+)\/(0|[1-9]\d{0,2})$/.exec(cidr);
  const base = match && address(match[1]);
  const prefix = Number(match?.[2]);
  if (!base || prefix > base.bits || (base.bits === 32 && match[1].includes(':'))) {
    throw new Error('Invalid network_access CIDR');
  }
  const hostBits = BigInt(base.bits - prefix);
  if (((base.value >> hostBits) << hostBits) !== base.value) throw new Error('Expected a network address');
  return peer => peer.bits === base.bits && (peer.value >> hostBits) === (base.value >> hostBits);
}

function compile(networkAccess) {
  const policies = new Map();
  for (const [id, { revision, lan = [], vpn = [], excludedPeers = [] }] of Object.entries(networkAccess)) {
    if (!Number.isSafeInteger(revision) || revision < 1 || ![lan, vpn, excludedPeers].every(Array.isArray)) {
      throw new Error('Invalid network_access policy');
    }
    const zones = { lan: lan.map(range), vpn: vpn.map(range) };
    // Two CIDRs overlap iff either contains the other's base address.
    const overlaps = (entries, other) => entries.some(entry => other.some(matches => matches(address(entry.split('/')[0]))));
    if (overlaps(lan, zones.vpn) || overlaps(vpn, zones.lan)) throw new Error('Overlapping network_access zones');
    const excluded = excludedPeers.map(ip => {
      const peer = address(ip);
      if (!peer) throw new Error('Invalid network_access excluded peer');
      return peer;
    });
    policies.set(id, { revision, zones, excluded });
  }
  return policies;
}

function classify(req, policies) {
  const { householdId, headers = {} } = req;
  if (!householdId || Object.hasOwn(headers, 'forwarded') || Object.hasOwn(headers, 'x-forwarded-for')) return null;
  const policy = policies.get(householdId);
  const peer = address(req.socket?.remoteAddress);
  if (!policy || !peer || policy.excluded.some(p => p.bits === peer.bits && p.value === peer.value)) return null;
  for (const [zone, ranges] of Object.entries(policy.zones)) {
    if (ranges.some(matches => matches(peer))) return { householdId, zone, revision: policy.revision };
  }
  return null;
}

export function networkEvidence(req, networkAccess = {}) {
  return classify(req, compile(networkAccess));
}

export function networkTrustResolver({ networkAccess = {}, scopedSessions = null, requireIsolation = false }) {
  const policies = compile(networkAccess);
  return (req, res, next) => {
    req.roles = [];
    req.isLocal = false;
    req.network = null;
    if (scopedSessions && !scopedSessions.boundFor(req)) return res.status(404).json({ code: 'unknown_household' });
    const binding = req.householdBinding;
    const verified = binding?.mapped === true || binding?.designated === true;
    if (verified && (!requireIsolation || scopedSessions)) req.network = classify(req, policies);
    req.isLocal = req.network !== null;
    next();
  };
}
