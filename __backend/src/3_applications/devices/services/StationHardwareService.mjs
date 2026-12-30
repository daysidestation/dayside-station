import { uuid } from '#system/utils/id.mjs';
import { sharedScreenAreas } from '#apps/auth/sharedScreen.mjs';
import { hardwareId, hardwareRevision } from '#shared-contracts/devices/deviceReport.mjs';

const ok = body => ({ status: 200, body });
const refused = status => ({ status });
const only = (input, allowed) => input && typeof input === 'object' && !Array.isArray(input)
  && Object.keys(input).every(key => allowed.includes(key));
const MAX_AGE = 30_000;

// The station owns the inventory and all physical operations. This service can
// only narrow advertised actions, and never retries a lost command.
export class StationHardwareService {
  #reports;
  #names;
  #operations = new Map();
  #logger;
  #clock;

  /** `names` puts the household's own names on the snapshot (HardwareNames). */
  constructor({ reports, names = null, logger, clock = Date }) {
    this.#reports = reports;
    this.#names = names;
    this.#logger = logger;
    this.#clock = clock;
  }

  /**
   * What a screen's grants let it do with the station's equipment, or null.
   * Seeing it needs the Fitness area. Recovering needs that area with acting.
   */
  access(grants, action) {
    const fitness = sharedScreenAreas(grants ?? []).find(area => area.id === 'fitness');
    return fitness && (action !== 'recover' || fitness.act) ? { recover: fitness.act === true } : null;
  }

  request({ host, householdId, caller, recoveryRoles, currentAccess }, action, input) {
    const now = this.#clock.now();
    for (const [id, op] of this.#operations) {
      if (now - op.started >= 600_000) this.#operations.delete(id);
    }
    if (action === 'operation') {
      const op = this.#operations.get(input.id);
      if (op?.host !== host || !op.callers.has(caller)) return refused(404);
      return ok(this.#progress(op, now));
    }
    const hardware = this.#reports.hardware(host, householdId);
    if (!hardware) return refused(503);
    const { history, events, commands, ...snapshot } = hardware;
    const stale = hardware.ageMs >= MAX_AGE || hardware.offline;
    const slots = hardware.slots.map(s => ({ ...s, actions: s.actions.filter(a =>
      commands.includes('hardware-' + a) && (a === 'check' || (!stale && recoveryRoles.includes(s.role)))) }));
    if (action === 'snapshot') {
      const roles = stale ? hardware.roles.map(r => ({ ...r, state: 'unknown' })) : hardware.roles;
      const seen = { ...snapshot, roles, slots };
      return ok(this.#names?.apply(householdId, host, seen) ?? seen);
    }
    const allowed = action === 'history' ? ['slot', 'minutes'] : ['slot', 'revision', 'idempotencyKey'];
    if (!only(input, allowed) || (input.slot !== undefined && !hardwareId(input.slot))) return refused(400);
    const slot = slots.find(s => s.id === input.slot);
    if (input.slot && !slot) return refused(404);
    if (action === 'history') {
      const { minutes = '20' } = input;
      if (!slot || typeof minutes !== 'string' || !/^[1-9]\d{0,3}$/.test(minutes) || Number(minutes) > 1440) return refused(400);
      const since = now - Number(minutes) * 60_000;
      const matches = row => row.slot === slot.id && Date.parse(row.at) >= since && Date.parse(row.at) <= now;
      const byTime = new Map(history.filter(matches).map(row => [Math.floor(Date.parse(row.at) / 60_000), row]));
      const end = Math.floor(now / 60_000);
      const buckets = Array.from({ length: Number(minutes) }, (_, i) => {
        const minute = end - Number(minutes) + i + 1;
        return byTime.get(minute) ?? { slot: slot.id, at: new Date(minute * 60_000).toISOString(),
          packets: null, gaps: null, maxGapMs: null, invalid: null, frozen: null, accepted: null, rssiDbm: null };
      });
      return ok({ history: buckets, events: events.filter(matches) });
    }

    const { revision, idempotencyKey: key } = input;
    const recover = action === 'recover';
    if (!['check', 'recover'].includes(action) || !hardwareRevision(revision)
      || ((recover || key !== undefined) && !hardwareId(key)) || (recover && !slot)) return refused(400);
    const recent = [...this.#operations.values()].filter(op => op.host === host);
    const replay = key && recent.find(op => op.key === key && op.callers.has(caller));
    const same = op => op.action === action && op.slot === slot?.id && op.revision === revision;
    if (replay) return same(replay) ? { status: 202, body: this.#progress(replay, now) } : refused(409);
    if (revision !== hardware.revision) return refused(409);
    if (hardware.offline || !commands.includes('hardware-' + action)) return refused(503);
    if (!slot && slots.length && !slots.some(row => row.actions.includes('check'))) return refused(403);
    if (slot && !slot.actions.includes(action)) return refused(403);
    const busy = recent.find(op => !op.result);
    if (busy) {
      if (recover || !same(busy)) return refused(409);
      busy.callers.add(caller);
      return { status: 202, body: this.#progress(busy, now) };
    }
    if (recent.some(op => now - op.started < 10_000 ||
      (recover && op.action === action && op.slot === slot.id && now - op.started < 300_000))) return refused(429);

    const op = { id: uuid(), callers: new Set([caller]), host, action, revision, slot: slot?.id, key, started: now };
    this.#operations.set(op.id, op);
    const authorize = async () => {
      if (!await currentAccess()) return false;
      const latest = this.#reports.hardware(host, householdId);
      if (!latest || latest.offline || !latest.commands.includes('hardware-' + action)) return false;
      if (recover && (latest.revision !== revision || latest.ageMs >= MAX_AGE)) return false;
      return slot ? latest.slots.some(s => s.id === slot.id && s.actions.includes(action))
        : !latest.slots.length || latest.slots.some(s => s.actions.includes('check'));
    };
    this.#reports.send(host, 'hardware-' + action, { revision, ...(slot && { slot: slot.id }) }, { timeoutMs: 30_000, authorize })
      .then(answer => {
        const current = this.#reports.hardware(host, householdId);
        const result = answer.state === 'done' ? answer.result : null;
        const verified = result?.state === 'verified' && current && current.revision !== revision
          && current.ageMs < MAX_AGE && result.revision === current.revision
          && (!recover || current.slots.some(s => s.id === slot.id && s.function === 'scanning' && s.presence === 'present'));
        const state = verified ? 'verified' : ['failed', 'deferred'].includes(result?.state) ? result.state
          : answer.state === 'failed' ? 'failed' : 'unknown';
        op.result = { state, ...(current && { revision: current.revision }),
          ...(hardwareId(result?.reason) && { reason: result.reason }),
          ...(answer.error === 'access_changed' && { reason: answer.error }) };
        this.#logger?.info?.('station.hardware.result', { host, action, id: op.id, state });
      });
    return { status: 202, body: this.#progress(op, now) };
  }

  #progress(op, now) {
    return { id: op.id, ...(op.result ?? { state: now - op.started >= 5000 ? 'pending' : 'requested' }) };
  }
}
