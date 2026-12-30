import { systemClock } from '#system/clock/index.mjs';
import { shortIdFromUuid, uuid } from '#system/utils/id.mjs';

/** How long a page may hold the piano unheard. Longer than the station's own stalls, which come in a row
 *  (about 14 s without an answer, 2026-12-29), so that one does not take it away. */
const LEASE_MS = 24_000;
/** Heard from again within this, the piano's screens count as there without a break. */
const CONTACT_MS = 6000;

// A revoked lease remains a barrier until the old page is silent or acknowledges teardown.
export class ScreenGrantService {
  #leases = new Map();
  #owners = new Map();
  #contacts = new Map();
  #householdId;
  #answer;
  #clock;
  #logger;
  #bootUntil;

  constructor({ householdId, answer, clock = systemClock, logger }) {
    this.#householdId = householdId;
    this.#answer = answer;
    this.#clock = clock;
    this.#bootUntil = clock.elapsed() + LEASE_MS;
    this.#logger = logger;
  }

  // Stable storage namespace across elections and restarts. Generation is the ephemeral authority.
  sessionFor(deviceId) {
    const pair = this.#answer(deviceId);
    return pair ? shortIdFromUuid(JSON.stringify([this.#householdId, ...[deviceId, pair.other].sort()]), 24) : null;
  }

  contactFor(deviceId) {
    return this.#contacts.get(this.sessionFor(deviceId)) ?? null;
  }

  observe(deviceId) {
    const sessionId = this.sessionFor(deviceId);
    if (!sessionId) return;
    const now = this.#clock.epoch();
    const prior = this.#contacts.get(sessionId);
    const since = prior && now - prior.lastContact <= CONTACT_MS ? prior.since : now;
    this.#contacts.set(sessionId, { since, lastContact: now });
  }

  changeOwner(pairId, deviceId) {
    const before = this.#owners.get(pairId);
    if (before === deviceId) return;
    this.#owners.set(pairId, deviceId);
    const lease = this.#leases.get(pairId);
    if (lease) lease.revoked = true;
    this.#log('owner', pairId, lease, { before, owner: deviceId });
  }

  #log(event, pairId, lease, extra) {
    this.#logger?.info?.('screen-grant.' + event, {
      pairId, revision: this.#answer(pairId)?.revision, generation: lease?.grant.generation,
      sessionId: lease?.grant.sessionId, instanceId: lease?.grant.instanceId, ...extra,
    });
  }

  claim(deviceId, instanceId, generation) {
    const now = this.#clock.elapsed();
    const pair = this.#answer(deviceId);
    if (now < this.#bootUntil || !pair?.ready || !pair.lead || !instanceId) return null;
    const pairId = this.#owners.get(deviceId) === deviceId ? deviceId : pair.other;
    if (this.#owners.get(pairId) !== deviceId) return null;
    const lease = this.#leases.get(pairId);
    const sessionId = this.sessionFor(deviceId);
    if (generation !== undefined) {
      if (!this.current({ householdId: this.#householdId, deviceId, instanceId, generation, sessionId })) return null;
      lease.expires = now + LEASE_MS;
      return lease.grant;
    }
    if (lease && now < lease.expires) return null;
    const grant = Object.freeze({ instanceId, generation: uuid(), sessionId, ttlMs: LEASE_MS });
    const next = { grant, deviceId, expires: now + LEASE_MS, revoked: false };
    this.#leases.set(pairId, next);
    this.#log('issued', pairId, next, { deviceId });
    return grant;
  }

  #matching(a) {
    if (!a || a.householdId !== this.#householdId) return null;
    const pair = this.#answer(a.deviceId);
    if (!pair) return null;
    for (const id of [a.deviceId, pair.other]) {
      const lease = this.#leases.get(id);
      if (lease && lease.deviceId === a.deviceId && lease.grant.generation === a.generation
          && lease.grant.instanceId === a.instanceId && lease.grant.sessionId === a.sessionId) return id;
    }
    return null;
  }

  current(a) {
    const lease = this.#leases.get(this.#matching(a));
    return !!lease && !lease.revoked && this.#clock.elapsed() < lease.expires
      && this.#answer(a.deviceId)?.lead === true && a.sessionId === this.sessionFor(a.deviceId);
  }

  release(a) {
    const id = this.#matching(a);
    if (!id) return;
    this.#log('released', id, this.#leases.get(id), { deviceId: a.deviceId });
    this.#leases.delete(id);
  }

  belongsTo(householdId) { return householdId === this.#householdId; }
}
