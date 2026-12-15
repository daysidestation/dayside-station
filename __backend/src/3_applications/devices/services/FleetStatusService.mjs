/**
 * The household's own hardware and services that are neither a screen nor a
 * speaker (the server machine, the Dayside Station app on it, the playback hub, the
 * ESP relays and readers, the e-ink panels, the garage sensor bridge), each with
 * whether it is up and when it was last heard from, and for each a drill-down:
 * what it is and its recent log events. Read by the phone's Devices tab (Other)
 * through GET /api/v1/fleet/status and GET /api/v1/fleet/:id.
 *
 * A member is `{ id, name, kind, read, info?, logs?, keepalive? }`:
 *   - `read(now)` answers `{ state, lastSeenAt?, detail? }` (may be async), where
 *     state is:
 *       'online'  heard from within its window, or its link is open now
 *       'quiet'   heard from since the server started, but not lately. For a
 *                 board that sends no keepalive this is its resting state, not
 *                 a fault: `keepalive: false` says so.
 *       'offline' a member that keeps alive and has gone past its window
 *       'unknown' nothing heard since the server started (last-seen is kept in
 *                 memory, so a deploy forgets it)
 *   - `info(now)` answers `[{ label, value }]` for its drill-down (may be async).
 *   - `logs` is a LogsQL filter selecting its own events in the log store, or a
 *     function of `{ searching }` answering one (the app shows its warnings and
 *     errors until a search asks for everything).
 * A member whose read throws or takes too long is reported 'unknown' with why:
 * one broken source never hides the rest.
 */
const READ_TIMEOUT_MS = 3000;

export class FleetStatusService {
  #members;
  #clock;
  #startedAt;
  #queryLogs;
  #scheduler;

  /**
   * @param {{ members?: object[], clock?: { now(): number }, queryLogs?: (logsql: string) => Promise<object[]>,
   *   scheduler: { withDeadline(work: Promise<any>, options: object): Promise<any> } }} deps
   *   `scheduler` is the IApplicationScheduler that bounds each member's read.
   */
  constructor({ members = [], clock = Date, queryLogs = null, scheduler } = {}) {
    if (!scheduler?.withDeadline) throw new TypeError('FleetStatusService requires scheduler');
    this.#scheduler = scheduler;
    this.#members = members;
    this.#clock = clock;
    this.#startedAt = clock.now();
    this.#queryLogs = queryLogs;
  }

  async status() {
    const now = this.#clock.now();
    const members = await Promise.all(this.#members.map((m) => this.#row(m, now)));
    return { at: new Date(now).toISOString(), watchingSince: new Date(this.#startedAt).toISOString(), members };
  }

  /**
   * One member's drill-down: its row, what it is, and its newest log events
   * (newest first, within `hours`), narrowed by `search` when given.
   * Null for an id that is not a member.
   */
  async detail(id, { search = '', hours = 24, limit = 40 } = {}) {
    const m = this.#members.find((x) => x.id === id);
    if (!m) return null;
    const now = this.#clock.now();
    const row = await this.#row(m, now);
    let info = [];
    try {
      info = (await this.#withTimeout(Promise.resolve(m.info ? m.info(now) : []))) || [];
    } catch (err) {
      info = [{ label: 'Details', value: `Could not read: ${err.message}` }];
    }
    const logs = await this.#logs(m, { search, hours, limit });
    return { member: row, info, logs };
  }

  async #row(m, now) {
    let read;
    try {
      read = (await this.#withTimeout(Promise.resolve(m.read(now)))) || { state: 'unknown' };
    } catch (err) {
      read = { state: 'unknown', detail: `Could not read: ${err.message}` };
    }
    return {
      id: m.id,
      name: m.name,
      kind: m.kind,
      state: read.state,
      lastSeenAt: read.lastSeenAt ? new Date(read.lastSeenAt).toISOString() : null,
      detail: read.detail || '',
      keepalive: m.keepalive !== false,
      opens: m.opens || null,
    };
  }

  #withTimeout(promise, ms = READ_TIMEOUT_MS) {
    return this.#scheduler.withDeadline(promise, { milliseconds: ms, errorFactory: () => new Error('no answer in time') });
  }

  async #logs(m, { search, hours, limit }) {
    if (!m.logs) return { available: false, reason: 'No log events for this one', events: [] };
    if (!this.#queryLogs) return { available: false, reason: 'The log store is not set up', events: [] };
    const window = Math.max(1, Math.min(168, Number(hours) || 24));
    const n = Math.max(1, Math.min(200, Number(limit) || 40));
    const words = searchFilter(search);
    const filter = typeof m.logs === 'function' ? m.logs({ searching: Boolean(words) }) : m.logs;
    const query = `_time:${window}h AND (${filter})${words ? ` AND ${words}` : ''} | sort by (_time desc) | limit ${n}`;
    try {
      const rows = await this.#queryLogs(query);
      return { available: true, hours: window, events: rows.map(logEvent) };
    } catch (err) {
      return { available: false, reason: `Could not read the log store: ${err.message}`, events: [] };
    }
  }
}

/**
 * A person's search as LogsQL: each word a quoted phrase, all required. Quotes
 * and backslashes are dropped, so a search can only narrow, never become a
 * query of its own.
 */
export function searchFilter(search) {
  const words = String(search || '').replace(/["\\]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 6);
  return words.map((w) => `"${w.slice(0, 60)}"`).join(' AND ');
}

/** A log row as the phone shows it: when, how bad, the event, and its data as short `key=value` pairs. */
export function logEvent(row) {
  const data = Object.entries(row)
    .filter(([k, v]) => k.startsWith('data.') && v !== '' && v !== 'null')
    .slice(0, 6)
    .map(([k, v]) => `${k.slice(5)}=${String(v).slice(0, 80)}`);
  return {
    at: row._time || null,
    level: row.level || 'info',
    event: row._msg || '',
    text: data.join(' · '),
    device: row['context.device'] || null,
  };
}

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
    const up = newest && Number.isFinite(newest.uptimeS) ? `Board up ${duration(newest.uptimeS * 1000)}` : '';
    if (open) return { state: 'online', lastSeenAt: at, detail: up || 'Connected' };
    if (now - newest.lastSeenAt <= freshMs) return { state: 'online', lastSeenAt: at, detail: up };
    return { state: keepalive ? 'offline' : 'quiet', lastSeenAt: at, detail: up };
  };
}

/** A panel that wakes on a timer: online while its last check-in is within two wakes and ten minutes. */
export function wakeRead({ lastAt, intervalMs, detail = "", now = Date.now() }) {
  if (!lastAt) return { state: 'unknown', detail };
  const at = new Date(lastAt).getTime();
  if (!Number.isFinite(at)) return { state: 'unknown', detail };
  const window = (intervalMs > 0 ? intervalMs * 2 : 12 * 3_600_000) + 600_000;
  return { state: now - at <= window ? 'online' : 'offline', lastSeenAt: at, detail };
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
