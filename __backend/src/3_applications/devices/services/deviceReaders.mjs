/** How each kind of hardware is heard: the readers the device registry's sources are built from. */

/**
 * Last frame per firmware source from the relays' event-bus frames, and which
 * sources hold a socket open now. `gateway` is the RelayWatchdogFirmwareGateway
 * (any frame from a listed source counts; a `hello` also carries the board's boot
 * count and uptime). `clientLinks` (`onClientMessage`, `onClientDisconnection`)
 * tells which client is which source, from the frames it sends, and when that
 * client goes: a board that keeps its socket up
 * with ping and pong (the OMR reader) sends no frames while idle, but its open
 * socket says it is there.
 */
export function createFirmwareLastSeen({ gateway, clientLinks = null, sources, clock = Date }) {
  const seen = new Map();
  const clients = new Map(); // clientId -> source
  gateway.subscribe(Object.fromEntries(sources.map((s) => [s, {}])), (signal) => {
    const prev = seen.get(signal.relayId) || {};
    seen.set(signal.relayId, {
      lastSeenAt: clock.now(),
      bootCount: Number.isFinite(signal.bootCount) ? signal.bootCount : prev.bootCount,
      uptimeS: Number.isFinite(signal.uptimeS) ? signal.uptimeS : prev.uptimeS,
      firmware: signal.firmware ?? prev.firmware,
      signalDbm: signal.signalDbm ?? prev.signalDbm,
      freeMemoryBytes: signal.freeMemoryBytes ?? prev.freeMemoryBytes,
    });
  });
  clientLinks?.onClientMessage?.((clientId, frame) => {
    if (sources.includes(frame?.source)) clients.set(clientId, frame.source);
  });
  clientLinks?.onClientDisconnection?.((clientId) => {
    const source = clients.get(clientId);
    if (!source) return;
    clients.delete(clientId);
    const prev = seen.get(source);
    if (prev) seen.set(source, { ...prev, lastSeenAt: Math.max(prev.lastSeenAt, clock.now()) });
  });
  return {
    get: (source) => seen.get(source) || null,
    connected: (source) => [...clients.values()].includes(source),
  };
}

/**
 * A firmware member's read: online while its socket is open or within `freshMs`
 * of its last frame; past that, offline for a board that keeps alive and quiet
 * for one that does not.
 */
export function firmwareRead({ lastSeen, sources, freshMs = 120_000, keepalive = true }) {
  return (now) => {
    let newest = null;
    let open = false;
    for (const s of sources) {
      const e = lastSeen.get(s);
      if (e && (!newest || e.lastSeenAt > newest.lastSeenAt)) newest = e;
      if (lastSeen.connected?.(s)) open = true;
    }
    if (!newest && !open) return { state: 'unknown' };
    const at = open ? now : newest.lastSeenAt;
    const hasUptime = Number.isFinite(newest?.uptimeS);
    const up = hasUptime ? `Board up ${duration(newest.uptimeS * 1000)}` : '';
    const said = {
      ...(newest?.firmware ? { build: { form: 'esp32', id: newest.firmware } } : {}),
      ...(hasUptime ? { bootedAt: newest.lastSeenAt - newest.uptimeS * 1000 } : {}),
      vitals: { signalDbm: newest?.signalDbm, freeMemoryBytes: newest?.freeMemoryBytes },
    };
    if (open) return { state: 'online', lastSeenAt: at, detail: up || 'Connected', ...said };
    if (now - newest.lastSeenAt <= freshMs) return { state: 'online', lastSeenAt: at, detail: up, ...said };
    return { state: keepalive ? 'offline' : 'quiet', lastSeenAt: at, detail: up, ...said };
  };
}

/** A panel that wakes on a timer: online while its last check-in is within two wakes and ten minutes. */
export function wakeRead({ lastAt, intervalMs, detail = "", now = Date.now() }) {
  if (!lastAt) return { state: 'unknown', detail };
  const at = new Date(lastAt).getTime();
  if (!Number.isFinite(at)) return { state: 'unknown', detail };
  const window = (intervalMs > 0 ? intervalMs * 2 : 12 * 3_600_000) + 600_000;
  return { state: now - at <= window ? 'online' : 'offline', asleep: true, lastSeenAt: at, detail };
}

export function duration(ms) {
  const m = Math.floor(ms / 60_000);
  if (m < 60) return `${Math.max(1, m)} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

/** "6h", "15min", "30m", "90s", "2 h" → milliseconds; 0 when it cannot be read. */
export function intervalMs(text) {
  const m = String(text ?? '').trim().match(/^(\d+(?:\.\d+)?)\s*(s|sec|m|min|h|hr|d)?$/i);
  if (!m) return 0;
  const n = Number(m[1]);
  const unit = (m[2] || 's').toLowerCase();
  const per = { s: 1000, sec: 1000, m: 60_000, min: 60_000, h: 3_600_000, hr: 3_600_000, d: 86_400_000 }[unit];
  return Math.round(n * per);
}
