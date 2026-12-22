/**
 * BLE punching ball decoder ("FitBos Ball" family).
 *
 * The only place that knows this ball's GATT layout and frame format.
 *
 * GATT: vendor service 12340001-…; characteristic 12340003-… notifies one
 * frame per punch and nothing in between. 12340002-… is a write/command
 * channel of unknown format: never written. A second service (0x2600, chars
 * 7000/7001) is unused.
 *
 * Punch frame, 11 bytes: fe 01 05 af HH LL BB NN CC 5a 5a
 *   fe      start
 *   01      (constant)
 *   05      payload length
 *   af      type: hit
 *   HH LL   force, unsigned big-endian, unit unknown (stored raw)
 *   BB      100 in every capture: probably battery %; exposed as `battery`
 *           only when 0..100, always kept raw
 *   NN      8-bit hit counter since power-on, wraps
 *   CC      (sum(bytes[3..7]) + 0xAF) & 0xFF
 *   5a 5a   end
 *
 * Counter rules (modular, half range): +1 is the next punch; +2..+128 means
 * the ball counted punches we never received ("unseen") — recorded, never an
 * error (the ball counts while nobody is listening); 0 is a repeated
 * notification; a step backwards (-1..-127) is a ball restart.
 *
 * A punch made while the link is down reaches us only once it is back up, so
 * the first punch after a reconnect carries `disconnectedAt` and
 * `reconnectedAt`: when the latest outage since the last punch began and
 * ended (the same times its link events said).
 */

const FRAME_LENGTH = 11;
const START = 0xfe;
const TYPE_HIT = 0xaf;
const END = 0x5a;
const COUNTER_MOD = 256;
const FORWARD_RANGE = 128;

const toHex = (bytes) => Array.from(bytes, (b) => (b & 0xff).toString(16).padStart(2, '0')).join('');

/** Decode one notification. Pure: no state. */
export function decodePunchFrame(data) {
  const bytes = Array.from(data || [], (b) => Number(b) & 0xff);
  const rawHex = toHex(bytes);
  if (bytes.length !== FRAME_LENGTH) return { valid: false, reason: 'length', length: bytes.length, rawHex };
  if (bytes[0] !== START) return { valid: false, reason: 'start', rawHex };
  if (bytes[3] !== TYPE_HIT) return { valid: false, reason: 'type', frameType: bytes[3], rawHex };
  if (bytes[9] !== END || bytes[10] !== END) return { valid: false, reason: 'end', rawHex };
  const force = (bytes[4] << 8) | bytes[5];
  const batteryRaw = bytes[6];
  const hitCounter = bytes[7];
  const checksum = bytes[8];
  const checksumExpected = (bytes[3] + bytes[4] + bytes[5] + bytes[6] + bytes[7] + 0xaf) & 0xff;
  const checksumOk = checksum === checksumExpected;
  return {
    valid: checksumOk,
    reason: checksumOk ? null : 'checksum',
    force,
    hitCounter,
    batteryRaw,
    battery: batteryRaw <= 100 ? batteryRaw : null,
    checksum,
    checksumExpected,
    checksumOk,
    rawHex,
  };
}

/** Manufacturer data from bleak ({ companyId: hex|bytes }) as { '0x0101': '06' }. */
function normalizeManufacturerData(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    const id = Number(key);
    const label = Number.isFinite(id) ? `0x${id.toString(16).padStart(4, '0')}` : String(key);
    out[label] = Array.isArray(value) ? toHex(value) : String(value ?? '').toLowerCase();
  }
  return Object.keys(out).length ? out : null;
}

export class PunchingBallDecoder {
  static SERVICE = '12340001-b5a3-f393-e0a9-e50e24dcca9e';
  static CHARACTERISTIC = '12340003-b5a3-f393-e0a9-e50e24dcca9e';
  static NAME_PREFIX = 'FitBos Ball_';
  static WS_TYPE = 'ble_punching_ball';
  /** The ball counts while nobody listens: its last counter outlives the monitor process. */
  static KEEPS_COUNT = true;
  /**
   * Monitor pacing. The ball has no bond and sleeps a second or three after
   * the last punch; it wakes on a punch, and a player is standing there
   * waiting, so it is looked for continuously: at most a second between
   * scans (each scan returns the moment the ball advertises), and the BlueZ
   * cache step (and its 1 s pause) is skipped.
   */
  static MONITOR = { backoffMinS: 0.5, backoffMaxS: 1, clearBluezCache: false };

  constructor() {
    this.seq = 0;
    this.lastCounter = null;
    this.lastPunchMono = null;
    this.reconnectedSinceLastPunch = false;
    this.disconnectedAt = null;
    this.reconnectedAt = null;
    this.connected = false;
    this.everConnected = false;
    this.last = null;
    this.advertisement = null;
    this.stats = {
      punches: 0, unseenPunches: 0, counterResets: 0, duplicates: 0, rejected: 0,
      connects: 0, reconnects: 0, disconnects: 0, errors: 0,
    };
  }

  /**
   * One notification. `meta` carries the monitor's receive clocks:
   * { monoMs (monotonic), wallMs (epoch ms) }.
   * Returns { kind: 'punch' | 'duplicate' | 'reject', ... } (never null).
   */
  processPacket(data, meta = {}) {
    const wallMs = Number.isFinite(meta.wallMs) ? meta.wallMs : Date.now();
    const monoMs = Number.isFinite(meta.monoMs) ? meta.monoMs : performance.now();
    const receivedAt = new Date(wallMs).toISOString();
    const frame = decodePunchFrame(data);
    const base = { seq: ++this.seq, receivedAt, receivedAtMono: monoMs, ...frame };

    if (!frame.valid) {
      this.stats.rejected += 1;
      this.last = { kind: 'reject', ...base };
      return this.last;
    }

    let unseen = 0;
    let counterReset = false;
    const previousCounter = this.lastCounter;
    if (previousCounter !== null) {
      const delta = (frame.hitCounter - previousCounter + COUNTER_MOD) % COUNTER_MOD;
      // Across a link drop the same counter is a ball that restarted its count
      // (it does when it wakes), never a repeated notification.
      if (delta === 0 && !this.reconnectedSinceLastPunch) {
        this.stats.duplicates += 1;
        this.last = { kind: 'duplicate', ...base, previousCounter };
        return this.last;
      }
      if (delta !== 0 && delta <= FORWARD_RANGE) unseen = delta - 1;
      else {
        // A restarted count started at 1: the punches before this one went by unseen.
        counterReset = true;
        unseen = Math.max(0, frame.hitCounter - 1);
      }
    }
    this.stats.unseenPunches += unseen;
    if (counterReset) this.stats.counterResets += 1;
    this.stats.punches += 1;

    const afterReconnect = this.reconnectedSinceLastPunch;
    const intervalMs = this.lastPunchMono !== null && !afterReconnect
      ? Math.max(0, Math.round(monoMs - this.lastPunchMono)) : null;
    this.lastCounter = frame.hitCounter;
    this.lastPunchMono = monoMs;
    const disconnectedAt = afterReconnect ? this.disconnectedAt : null;
    const reconnectedAt = afterReconnect ? this.reconnectedAt : null;
    this.reconnectedSinceLastPunch = false;
    this.disconnectedAt = null;
    this.reconnectedAt = null;

    this.last = { kind: 'punch', ...base, previousCounter, unseen, counterReset, intervalMs, afterReconnect, disconnectedAt, reconnectedAt };
    return this.last;
  }

  /**
   * A monitor status line. Updates link counters and returns a link event
   * ({ event, ... }) worth broadcasting, or null.
   */
  onStatus(message = {}) {
    const at = new Date(Number.isFinite(message.wall_ms) ? message.wall_ms : Date.now()).toISOString();
    switch (message.status) {
      case 'found': {
        this.advertisement = {
          at,
          name: message.name || null,
          rssi: Number.isFinite(message.rssi) ? message.rssi : null,
          manufacturerData: normalizeManufacturerData(message.manufacturer_data),
          nameMatches: typeof message.name === 'string' ? message.name.startsWith(PunchingBallDecoder.NAME_PREFIX) : null,
        };
        return { event: 'advertisement', ...this.advertisement };
      }
      case 'connected':
        if (this.everConnected) this.stats.reconnects += 1;
        else this.stats.connects += 1;
        this.everConnected = true;
        this.connected = true;
        if (this.disconnectedAt !== null) this.reconnectedAt = at;
        return { event: 'connected', at, reconnect: this.stats.reconnects > 0 };
      case 'disconnected':
        if (!this.connected) return null;
        this.connected = false;
        this.stats.disconnects += 1;
        this.reconnectedSinceLastPunch = true;
        this.disconnectedAt = at;
        this.reconnectedAt = null;
        return { event: 'disconnected', at, reason: message.message || null };
      case 'error':
        this.stats.errors += 1;
        if (this.connected) {
          this.connected = false;
          this.stats.disconnects += 1;
          this.reconnectedSinceLastPunch = true;
          this.disconnectedAt = at;
          this.reconnectedAt = null;
          return { event: 'disconnected', at, reason: message.message || 'error' };
        }
        return null;
      default:
        return null;
    }
  }

  _envelope(deviceConfig, data) {
    const id = String(deviceConfig?.key || deviceConfig?.id || deviceConfig?.name || 'punching_ball');
    return {
      topic: 'fitness',
      source: 'fitness',
      type: PunchingBallDecoder.WS_TYPE,
      deviceId: id,
      equipmentId: id,
      deviceName: deviceConfig?.name || null,
      timestamp: new Date().toISOString(),
      data: { ...data, link: { connected: this.connected, ...this.stats } },
    };
  }

  /** The last processed notification as a fitness-topic payload. */
  formatForWebSocket(deviceConfig) {
    if (!this.last) return null;
    return this._envelope(deviceConfig, { event: this.last.kind, punch: this.last });
  }

  formatStatusForWebSocket(deviceConfig, statusEvent) {
    if (!statusEvent) return null;
    const { event, ...rest } = statusEvent;
    return this._envelope(deviceConfig, { event, ...rest });
  }

  /** One console line per punch (punches are seconds apart, not 4 Hz). */
  describe(result) {
    if (!result) return null;
    if (result.kind !== 'punch') return `Punching ball: ${result.kind}${result.reason ? ` (${result.reason})` : ''} ${result.rawHex}`;
    const extra = [result.unseen ? `unseen ${result.unseen}` : '', result.counterReset ? 'counter reset' : ''].filter(Boolean).join(', ');
    return `Punching ball: force ${result.force} #${result.hitCounter}${extra ? ` (${extra})` : ''}`;
  }

  /** Monitor process ended. */
  reset() {
    this.lastCounter = null;
    this.lastPunchMono = null;
    this.connected = false;
    this.reconnectedSinceLastPunch = false;
    this.disconnectedAt = null;
    this.reconnectedAt = null;
    this.last = null;
  }
}

export default PunchingBallDecoder;
