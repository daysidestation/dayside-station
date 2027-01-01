/**
 * Every device the household has, once: what the household calls it (`devices.yml`), what it says about itself,
 * whether it can be heard, and whether its software is the newest for it.
 *
 * Three readers of one registry:
 *   - `devices()`   every device, for the admin Devices page (GET /api/v1/fleet/devices)
 *   - `status()`    the ones that are neither a screen nor a speaker, for the phone's Devices tab, Other
 *                   (GET /api/v1/fleet/status)
 *   - `detail(id)`  one source's drill-down: what it is and its recent log events (GET /api/v1/fleet/:id)
 *
 * A source is one way of hearing a device: `{ id, name, kind, read, device?, ours?, sleeps?, listed?, info?, logs?,
 * keepalive?, opens? }`. A device can have several (the garage screen and its sensor bridge are one box).
 *   - `device` is the device it speaks for; its own id when not given.
 *   - `ours` says our software runs there; `sleeps` that long silences are normal; `listed: false` keeps a
 *     screen or a speaker out of `status()`.
 *   - `read(now)` answers `{ state, lastSeenAt?, detail?, asleep?, build?, bootedAt?, startedAt?, vitals?, health?, attached?, displays?, now? }` (may be async), where
 *     state is:
 *     `now` is what it is playing (`{ state, title, image, position, duration }`), and the state:
 *       'online'  heard from within its window, or its link is open now
 *       'quiet'   heard from, but not lately. For a board that sends no keepalive this is its resting state, not
 *                 a fault: `keepalive: false` says so.
 *       'offline' a source that keeps alive and has gone past its window
 *       'unknown' nothing heard since the server started
 *   - `info(now, reading)` answers `[{ label, value }]` for its drill-down (may be async).
 *   - `logs` is a LogsQL filter selecting its own events in the log store, or a function of `{ searching }`
 *     answering one (the app shows its warnings and errors until a search asks for everything).
 *   - Screen sources also check each returned row with acceptsLog and supply a healthLogs filter for busy pages.
 * A source whose read throws or takes too long is reported 'unknown' with why: one broken source never hides the
 * rest.
 *
 * What was last heard is kept in `store`, so a deploy forgets nobody: a source not heard since the start answers
 * 'quiet' with the saved time, and its last known build stays, marked with when it was said.
 */
import { isStationEvent, stationEvent } from './stationLogs.mjs';
import { parseBuild, parseVitals } from '#shared-contracts/devices/deviceReport.mjs';
import { connectionState, recentUse, softwareState, USE_SLOT_MS } from '#domains/devices/deviceState.mjs';

const READ_TIMEOUT_MS = 3000;
/** A last-heard time is only worth a write this often. A new build, or a new quarter hour of use, is written at once. */
const SAVE_EVERY_MS = 10 * 60_000;
const STATE_RANK = { online: 3, quiet: 2, offline: 1, unknown: 0 };

const iso = value => {
  const at = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
};
const newer = (a, b) => (!a ? b : !b ? a : a > b ? a : b);

export class DeviceRegistryService {
  #sources;
  #readDevices;
  #readBuilds;
  #readLock;
  #readCommands;
  #readScreens;
  #store;
  #clock;
  #startedAt;
  #queryLogs;
  #scheduler;
  #logger;
  #saved = null;
  #writtenAt = new Map();
  #dirty = false;

  /**
   * @param {{ sources?: object[], readDevices?: () => object, readBuilds?: () => object,
   *   readLock?: (deviceId: string) => object|null, readCommands?: (deviceId: string) => string[], readScreens?: (deviceId: string) => object[],
   *   store?: { load(): object, save(heard: object): void }, clock?: { now(): number },
   *   queryLogs?: (logsql: string) => Promise<object[]>, logger?: object,
   *   scheduler: { withDeadline(work: Promise<any>, options: object): Promise<any> } }} deps
   *   `readDevices` answers the household's devices by id; `readBuilds` the newest build by target;
   *   `readLock` what the lock watch last found, null for a device that is no kiosk; `readCommands` what a device can be
   *   told to do from here.
   *   `scheduler` is the IApplicationScheduler that bounds each read.
   */
  constructor({ sources = [], readDevices = () => ({}), readBuilds = () => ({}), readLock = () => null, readCommands = () => [], readScreens = () => [], store = null, clock = Date,
    queryLogs = null, scheduler, logger = null } = {}) {
    if (!scheduler?.withDeadline) throw new TypeError('DeviceRegistryService requires scheduler');
    this.#sources = sources;
    this.#readDevices = readDevices;
    this.#readBuilds = readBuilds;
    this.#readLock = readLock;
    this.#readCommands = readCommands;
    this.#readScreens = readScreens;
    this.#store = store;
    this.#clock = clock;
    this.#startedAt = clock.now();
    this.#queryLogs = queryLogs;
    this.#scheduler = scheduler;
    this.#logger = logger;
  }

  async status() {
    const now = this.#clock.now();
    const listed = this.#sources.filter((s) => s.listed !== false);
    const members = (await this.#read(listed, now)).map(row);
    return { at: iso(now), watchingSince: iso(this.#startedAt), members };
  }

  /** Every device, household order first, then what only its source knows about. */
  async devices() {
    const now = this.#clock.now();
    const heard = await this.#read(this.#sources, now);
    const household = this.#try(this.#readDevices, 'devices');
    const builds = this.#try(this.#readBuilds, 'builds');
    const ids = new Set([...Object.keys(household), ...heard.map(({ source }) => deviceOf(source))]);
    return { at: iso(now), devices: [...ids].map((id) => this.#device(id, household[id],
      heard.filter(({ source }) => deviceOf(source) === id), builds)) };
  }

  /** Reads every source so what it says is saved, whether or not anyone is looking. */
  async refresh() { await this.#read(this.#sources, this.#clock.now()); }

  /**
   * One source's drill-down: its row, what it is, and its newest log events
   * (newest first, within `hours`), narrowed by `search` when given.
   * Null for an id that is not a source.
   */
  async detail(id, { search = '', hours = 24, limit = 40 } = {}) {
    const source = this.#sources.find((s) => s.id === id);
    if (!source) return null;
    const now = this.#clock.now();
    const [heard] = await this.#read([source], now);
    let info = [];
    try {
      info = (await this.#withTimeout(Promise.resolve(source.info ? source.info(now, heard.reading) : []))) || [];
    } catch (err) {
      info = [{ label: 'Details', value: `Could not read: ${err.message}` }];
    }
    const logs = await this.#logs(source, { search, hours, limit });
    return { member: row(heard), info, logs };
  }

  #device(id, config, heard, builds) {
    // The liveliest source speaks for the device; the others fill in what it does not say.
    const said = [...heard].sort((a, b) => STATE_RANK[b.reading.state] - STATE_RANK[a.reading.state]);
    const best = said[0];
    const reported = said.find(({ reading }) => reading.build)?.reading;
    const ours = heard.some(({ source }) => source.ours === true);
    const build = reported?.build ?? null;
    const newest = parseBuild(builds[build?.target ?? id]);
    const lastSeenAt = heard.reduce((at, { reading }) => newer(at, reading.lastSeenAt), null);
    return {
      id,
      name: config?.name ?? best?.source.name ?? id,
      type: config?.type ?? best?.source.kind ?? null,
      place: typeof config?.location === 'string' ? config.location : null,
      icon: typeof config?.icon === 'string' ? config.icon : null,
      via: said.find(({ source }) => source.via)?.source.via ?? null,
      connection: { state: connectionState({ state: best?.reading.state ?? 'unknown',
        asleep: best?.reading.asleep === true, sleeps: best?.source.sleeps === true, lastSeenAt }), lastSeenAt, detail: best?.reading.detail ?? '' },
      software: { state: softwareState({ ours, build, newest }), build, saidAt: build ? reported.buildSaidAt : null, newest },
      // How the last update went, for one whose program is replaced by it.
      update: said.find(({ reading }) => reading.update)?.reading.update ?? null,
      now: said.find(({ reading }) => reading.now)?.reading.now ?? null,
      usedAt: [...new Set(heard.flatMap(({ reading }) => reading.used))].sort((a, b) => a - b).map((slot) => iso(slot * USE_SLOT_MS)),
      bootedAt: said.find(({ reading }) => reading.bootedAt)?.reading.bootedAt ?? null,
      vitals: Object.assign({}, ...said.map(({ reading }) => reading.vitals).reverse()),
      startedAt: said.find(({ reading }) => reading.startedAt)?.reading.startedAt ?? null,
      health: said.flatMap(({ reading }) => reading.health),
      attached: said.flatMap(({ reading }) => reading.attached),
      displays: said.flatMap(({ reading }) => reading.displays),
      // Of a device with several: each by the id its own commands go to.
      screens: this.#readScreens(id).map(screen => {
        const own = heard.find(({ source }) => source.id === `${screen.page}:terminal`)?.reading;
        return { ...screen, connection: own?.state ?? 'unknown', build: own?.build?.id ?? null, commands: this.#readCommands(screen.page) };
      }),
      commands: this.#readCommands(id),
      lock: this.#readLock(id),
      sources: heard.map(({ source }) => source.id),
    };
  }

  async #read(sources, now) {
    const heard = await Promise.all(sources.map(async (source) => ({ source, reading: await this.#reading(source, now) })));
    this.#save(now);
    return heard;
  }

  async #reading(source, now) {
    let read;
    try {
      read = (await this.#withTimeout(Promise.resolve(source.read(now)))) || { state: 'unknown' };
    } catch (err) {
      read = { state: 'unknown', detail: `Could not read: ${err.message}` };
    }
    const before = this.#heard()[source.id];
    const lastSeenAt = iso(read.lastSeenAt) ?? before?.lastSeenAt ?? null;
    const build = parseBuild(read.build);
    const reading = {
      // Heard before this start and not since: say when, rather than never.
      state: read.state === 'unknown' && !read.detail && before?.lastSeenAt ? 'quiet' : read.state,
      lastSeenAt,
      detail: read.detail || '',
      build: build ?? parseBuild(before?.build),
      buildSaidAt: build ? lastSeenAt ?? iso(now) : before?.buildSaidAt ?? null,
      asleep: read.asleep === true,
      bootedAt: iso(read.bootedAt),
      now: read.now ?? null,
      used: recentUse(before?.used, now, read.now?.state === 'playing'),
      vitals: parseVitals(read.vitals),
      update: read.update ?? null,
      startedAt: iso(read.startedAt),
      health: read.health ?? [],
      attached: read.attached ?? [],
      displays: read.displays ?? [],
    };
    this.#remember(source.id, reading, before);
    return reading;
  }

  #heard() {
    if (this.#saved) return this.#saved;
    this.#saved = { ...this.#try(() => this.#store?.load(), 'saved') };
    return this.#saved;
  }

  #remember(id, { lastSeenAt, build, buildSaidAt, used }, before) {
    if (!lastSeenAt && !build && !used.length) return;
    const next = { lastSeenAt, ...(build ? { build, buildSaidAt } : {}), ...(used.length ? { used } : {}) };
    this.#heard()[id] = next;
    const now = this.#clock.now();
    const news = build?.id !== before?.build?.id || used.at(-1) !== before?.used?.at(-1);
    if (news || (lastSeenAt !== before?.lastSeenAt && now - (this.#writtenAt.get(id) ?? -Infinity) >= SAVE_EVERY_MS)) {
      this.#writtenAt.set(id, now);
      this.#dirty = true;
    }
  }

  #save(now) {
    if (!this.#dirty || !this.#store) return;
    this.#dirty = false;
    try { this.#store.save(this.#heard()); } catch (err) {
      this.#logger?.warn?.('devices.registry.save-failed', { error: err.message, at: iso(now) });
    }
  }

  /** A household file that cannot be read leaves its part out; the rest still answers. */
  #try(read, what) {
    try { return read() ?? {}; } catch (err) {
      this.#logger?.warn?.('devices.registry.read-failed', { what, error: err.message });
      return {};
    }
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
    const query = (scope, count) => `_time:${window}h AND (${scope})${words ? ` AND ${words}` : ''} | sort by (_time desc) | limit ${count}`;
    try {
      const read = async (scope, count) => {
        const found = await this.#queryLogs(query(scope, count));
        return m.acceptsLog ? found.filter(m.acceptsLog) : found;
      };
      const rows = await read(filter, n);
      // A burst of key presses can otherwise push the latest health reading off the page.
      if (m.healthLogs && rows.length === n && !rows.some(row => row._msg === 'station.health')) {
        const [health] = await read(m.healthLogs, 1).catch(() => []);
        if (health?._msg === 'station.health') rows[n - 1] = health;
      }
      return { available: true, hours: window, events: rows.map(logEvent) };
    } catch (err) {
      // JSON parse errors can include raw fragments of a malformed log row.
      const reason = m.acceptsLog ? 'Could not read station logs' : `Could not read the log store: ${err.message}`;
      return { available: false, reason, events: [] };
    }
  }
}

const deviceOf = (source) => source.device ?? source.id;

/** A source as the phone's list shows it. */
function row({ source, reading }) {
  return {
    id: source.id,
    name: source.name,
    kind: source.kind,
    state: reading.state,
    lastSeenAt: reading.lastSeenAt,
    detail: reading.detail,
    keepalive: source.keepalive !== false,
    opens: source.opens || null,
  };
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
  if (isStationEvent(row._msg)) return stationEvent(row);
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
