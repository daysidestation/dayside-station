/**
 * PunchingBallActivityTracker — one punching ball's activity for a session.
 *
 * Fed with the satellite's `ble_punching_ball` payload `data` objects:
 *   { event: 'punch' | 'duplicate' | 'reject', punch: {...} }  one notification
 *   { event: 'advertisement' | 'connected' | 'disconnected', ... }  link events
 * Every payload also carries `link` (the satellite's running link counters).
 *
 * Derives the live numbers (punches, punches/min, last/peak/average force,
 * combos) and keeps the full record for the saved session: every punch with
 * its metadata, rejected frames, link events and the advertisement.
 *
 * Unseen punches (the ball's hit counter jumped forward) and counter resets
 * are recorded but never added to the punch total: the ball also counts
 * while nobody is listening.
 */

export const PUNCH_COMBO_WINDOW_MS = 600;
export const PUNCH_RATE_WINDOW_MS = 10_000;
/** Punches this long before a session starts still count toward it. */
export const PUNCH_STARTUP_WINDOW_MS = 60_000;
export const PUNCHING_BALL_TYPE = 'punching_ball';

const PUNCH_FIELDS = [
  'at', 'mono', 'force', 'counter', 'batteryRaw', 'checksumOk', 'intervalMs',
  'unseen', 'counterReset', 'afterReconnect', 'seq', 'bootId', 'rawHex',
];
const MAX_LINK_EVENTS = 500;
const MAX_REJECTS = 200;
const SEEN_KEYS = 512;

export const isPunchingBallEntry = (entry) => entry?.type === PUNCHING_BALL_TYPE;

/**
 * Cards (roster panel, fullscreen vitals) show a ball from its first punch of
 * the session until the session ends. It sleeps between rounds; the card stays
 * calm with its last numbers rather than leaving and returning.
 */
export const isPunchingBallShown = (snapshot) => Boolean(snapshot?.seenThisSession);

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

export class PunchingBallActivityTracker {
  constructor(equipmentId, { comboWindowMs = PUNCH_COMBO_WINDOW_MS, rateWindowMs = PUNCH_RATE_WINDOW_MS, maxStoredPunches = 5000 } = {}) {
    this.equipmentId = String(equipmentId);
    this.comboWindowMs = comboWindowMs;
    this.rateWindowMs = rateWindowMs;
    this.maxStoredPunches = maxStoredPunches;
    this.connected = false;
    this.everConnected = false;
    this.advertisement = null;
    this.lastSeenAt = null;
    this.deviceName = null;
    this.reset();
  }

  /** Session end: clear the session's record; link state stays. */
  reset() {
    this.punches = [];          // stored rows (objects), capped
    this.punchesDropped = 0;
    this.sessionPunches = 0;
    this.forceSum = 0;
    this.peakForce = null;
    this.lastForce = null;
    this.battery = null;
    this.batteryRaw = null;
    this.lastPunchAt = null;    // browser receive time (ms)
    this.recentAt = [];         // browser receive times inside the rate window
    this.combos = [];
    this.runLength = 0;
    this.unseenPunches = 0;
    this.counterResets = 0;
    this.rejectedFrames = 0;
    this.duplicates = 0;
    this.rejects = [];
    this.linkEvents = [];
    this.users = {};            // userId -> { punches, forceSum, peakForce } (card pick)
    this._tickPeak = null;
    this._seen = [];
    this._seenSet = new Set();
  }

  /** Session start: keep only punches from the startup window before it. */
  beginSession(startMs = Date.now()) {
    if (this.lastPunchAt != null && startMs - this.lastPunchAt <= PUNCH_STARTUP_WINDOW_MS) return this.snapshot(startMs);
    this.reset(); // link state (connected, advertisement) is not session data and stays
    return this.snapshot(startMs);
  }

  _remember(key) {
    if (this._seenSet.has(key)) return false;
    this._seenSet.add(key);
    this._seen.push(key);
    if (this._seen.length > SEEN_KEYS) this._seenSet.delete(this._seen.shift());
    return true;
  }

  _closeRun() {
    if (this.runLength >= 2) this.combos.push(this.runLength);
    this.runLength = 0;
  }

  _linkEvent(event, data, at) {
    this.linkEvents.push({ at: new Date(at).toISOString(), event, ...data });
    if (this.linkEvents.length > MAX_LINK_EVENTS) this.linkEvents.splice(0, this.linkEvents.length - MAX_LINK_EVENTS);
  }

  /** One payload `data` (plus the envelope's bootId, if any). Returns the new snapshot. */
  ingest(data, { timestamp = Date.now(), deviceName = null, assignedUserId = null } = {}) {
    if (!data || typeof data !== 'object') return this.snapshot(timestamp);
    if (deviceName) this.deviceName = deviceName;
    this.lastSeenAt = timestamp;
    const { event } = data;

    if (event === 'punch' && data.punch) {
      const p = data.punch;
      const key = `${data.bootId ?? ''}:${p.seq ?? ''}:${p.rawHex ?? ''}:${p.receivedAt ?? ''}`;
      if (p.seq != null && !this._remember(key)) return this.snapshot(timestamp);
      if (!this.connected) this.connected = true; // a punch proves the link
      const force = num(p.force);
      this.sessionPunches += 1;
      if (force != null) {
        this.forceSum += force;
        this.peakForce = this.peakForce == null ? force : Math.max(this.peakForce, force);
        this.lastForce = force;
        this._tickPeak = this._tickPeak == null ? force : Math.max(this._tickPeak, force);
      }
      if (assignedUserId) {
        const u = this.users[assignedUserId] || (this.users[assignedUserId] = { punches: 0, forceSum: 0, peakForce: null });
        u.punches += 1;
        if (force != null) {
          u.forceSum += force;
          u.peakForce = u.peakForce == null ? force : Math.max(u.peakForce, force);
        }
      }
      if (num(p.batteryRaw) != null) this.batteryRaw = num(p.batteryRaw);
      this.battery = num(p.battery);
      this.unseenPunches += Math.max(0, num(p.unseen) || 0);
      if (p.counterReset) this.counterResets += 1;

      const interval = num(p.intervalMs);
      if (interval != null && interval < this.comboWindowMs && this.runLength > 0) this.runLength += 1;
      else { this._closeRun(); this.runLength = 1; }

      this.lastPunchAt = timestamp;
      this.recentAt.push(timestamp);
      this._trimRate(timestamp);

      const row = {
        at: p.receivedAt ?? new Date(timestamp).toISOString(),
        mono: num(p.receivedAtMono), force, counter: num(p.hitCounter), batteryRaw: num(p.batteryRaw),
        checksumOk: p.checksumOk !== false, intervalMs: interval, unseen: num(p.unseen) || 0,
        counterReset: !!p.counterReset, afterReconnect: !!p.afterReconnect, seq: num(p.seq),
        bootId: data.bootId ?? null,
        // Raw bytes only where they tell something: a frame whose checksum failed.
        rawHex: p.checksumOk === false ? (p.rawHex ?? null) : null,
      };
      this.punches.push(row);
      if (this.punches.length > this.maxStoredPunches) {
        this.punches.shift();
        this.punchesDropped += 1;
      }
      return this.snapshot(timestamp);
    }

    if (event === 'reject') {
      this.rejectedFrames += 1;
      const p = data.punch || {};
      this.rejects.push({ at: p.receivedAt ?? new Date(timestamp).toISOString(), reason: p.reason ?? null, rawHex: p.rawHex ?? null });
      if (this.rejects.length > MAX_REJECTS) this.rejects.shift();
      return this.snapshot(timestamp);
    }

    if (event === 'duplicate') {
      this.duplicates += 1;
      return this.snapshot(timestamp);
    }

    if (event === 'advertisement') {
      this.advertisement = {
        name: data.name ?? null, rssi: num(data.rssi),
        manufacturerData: data.manufacturerData ?? null, nameMatches: data.nameMatches ?? null,
      };
      this._linkEvent('advertisement', this.advertisement, timestamp);
      return this.snapshot(timestamp);
    }

    if (event === 'connected') {
      this.connected = true;
      this.everConnected = true;
      this._linkEvent('connected', { reconnect: !!data.reconnect }, timestamp);
      return this.snapshot(timestamp);
    }

    if (event === 'disconnected') {
      this.connected = false;
      this._linkEvent('disconnected', { reason: data.reason ?? null }, timestamp);
      return this.snapshot(timestamp);
    }

    return this.snapshot(timestamp);
  }

  /** The strongest punch since the last call (one timeline tick), or null. */
  consumeTickPeak() {
    const peak = this._tickPeak;
    this._tickPeak = null;
    return peak;
  }

  _usersView() {
    return Object.fromEntries(Object.entries(this.users).map(([id, u]) => [id, {
      punches: u.punches, peakForce: u.peakForce,
      avgForce: u.punches > 0 && u.peakForce != null ? Math.round(u.forceSum / u.punches) : null,
    }]));
  }

  _trimRate(now) {
    const cutoff = now - this.rateWindowMs;
    while (this.recentAt.length && this.recentAt[0] < cutoff) this.recentAt.shift();
  }

  snapshot(now = Date.now()) {
    const lastAt = this.lastPunchAt;
    const runOpen = lastAt != null && now - lastAt < this.comboWindowMs;
    const cutoff = now - this.rateWindowMs;
    const inWindow = this.recentAt.filter((t) => t >= cutoff && t <= now).length;
    const combos = runOpen || this.runLength < 2 ? [...this.combos] : [...this.combos, this.runLength];
    const linkState = this.connected ? 'connected' : (this.everConnected || this.sessionPunches > 0 ? 'asleep' : 'waiting');
    return {
      equipmentId: this.equipmentId,
      deviceName: this.deviceName,
      connected: this.connected,
      online: this.connected,
      linkState,
      lastSeenAt: this.lastSeenAt,
      lastPunchAt: lastAt,
      seenThisSession: this.sessionPunches > 0,
      active: lastAt != null && now - lastAt <= this.rateWindowMs,
      sessionPunches: this.sessionPunches,
      punchesPerMinute: Math.round(inWindow * (60_000 / this.rateWindowMs)),
      lastForce: this.lastForce,
      peakForce: this.peakForce,
      avgForce: this.sessionPunches > 0 && this.peakForce != null ? Math.round(this.forceSum / this.sessionPunches) : null,
      battery: this.battery,
      batteryRaw: this.batteryRaw,
      currentCombo: runOpen ? this.runLength : 0,
      combos,
      comboCount: combos.length,
      longestCombo: combos.length ? Math.max(...combos) : 0,
      unseenPunches: this.unseenPunches,
      counterResets: this.counterResets,
      rejectedFrames: this.rejectedFrames,
      duplicates: this.duplicates,
      rssi: this.advertisement?.rssi ?? null,
      manufacturerData: this.advertisement?.manufacturerData ?? null,
      users: this._usersView(),
    };
  }

  /** The saved-session record (metadata.punching_balls.balls[]). */
  checkpoint(now = Date.now()) {
    const snap = this.snapshot(Math.max(now, (this.lastPunchAt ?? 0) + this.comboWindowMs));
    return {
      version: 1,
      equipmentId: this.equipmentId,
      deviceName: this.deviceName,
      totals: {
        punches: snap.sessionPunches, peakForce: snap.peakForce, avgForce: snap.avgForce,
        lastForce: snap.lastForce, forceSum: this.forceSum, battery: snap.battery, batteryRaw: snap.batteryRaw,
        unseenPunches: snap.unseenPunches, counterResets: snap.counterResets,
        rejectedFrames: snap.rejectedFrames, duplicates: snap.duplicates,
        comboCount: snap.comboCount, longestCombo: snap.longestCombo,
      },
      users: Object.fromEntries(Object.entries(this.users).map(([id, u]) => [id, { ...u }])),
      combos: snap.combos,
      lastPunchAt: this.lastPunchAt,
      advertisement: this.advertisement,
      punches: { fields: PUNCH_FIELDS, rows: this.punches.map((row) => PUNCH_FIELDS.map((f) => row[f] ?? null)) },
      punchesDropped: this.punchesDropped,
      rejects: [...this.rejects],
      linkEvents: [...this.linkEvents],
    };
  }

  /** Restore a saved record (a resumed session). Live link state is kept. */
  restore(record) {
    if (!record || record.version !== 1) return false;
    const t = record.totals || {};
    this.sessionPunches = num(t.punches) || 0;
    this.forceSum = num(t.forceSum) ?? ((num(t.avgForce) || 0) * this.sessionPunches);
    this.peakForce = num(t.peakForce);
    this.lastForce = num(t.lastForce);
    this.battery = num(t.battery);
    this.batteryRaw = num(t.batteryRaw);
    this.unseenPunches = num(t.unseenPunches) || 0;
    this.counterResets = num(t.counterResets) || 0;
    this.rejectedFrames = num(t.rejectedFrames) || 0;
    this.duplicates = num(t.duplicates) || 0;
    this.users = Object.fromEntries(Object.entries(record.users || {}).map(([id, u]) => [id, {
      punches: num(u?.punches) || 0, forceSum: num(u?.forceSum) || 0, peakForce: num(u?.peakForce),
    }]));
    this.combos = Array.isArray(record.combos) ? record.combos.filter((n) => Number.isFinite(n)) : [];
    this.runLength = 0;
    this.lastPunchAt = num(record.lastPunchAt);
    this.deviceName = record.deviceName ?? this.deviceName;
    this.advertisement = this.advertisement ?? record.advertisement ?? null;
    const fields = record.punches?.fields || [];
    this.punches = (record.punches?.rows || []).map((r) => Object.fromEntries(fields.map((f, i) => [f, r[i]])));
    this.punchesDropped = num(record.punchesDropped) || 0;
    this.rejects = Array.isArray(record.rejects) ? [...record.rejects] : [];
    this.linkEvents = Array.isArray(record.linkEvents) ? [...record.linkEvents] : [];
    return true;
  }
}

export default PunchingBallActivityTracker;
