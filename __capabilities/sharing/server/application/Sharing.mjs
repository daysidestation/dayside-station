/**
 * Invitations, sessions and standing peers, with their grants. It knows nothing of relays: a grant belongs to
 * a key, so it means the same over any transport. It gives nobody household membership.
 *
 * A grant is { operation, resource, fields }. `fields` lists what may leave; null means the owner's whole answer.
 * store.change(fn) runs fn on the saved value, one call at a time, and saves what it returns.
 * digest(secret) is how an invitation's secret is kept.
 */
const EMPTY = Object.freeze({ invitations: {}, sessions: {}, peers: {} });
const NEVER = Number.MAX_SAFE_INTEGER;
const pick = (value, fields) => {
  if (!fields) return value;
  if (Array.isArray(value)) return value.map(row => pick(row, fields));
  return Object.fromEntries(fields.filter(field => Object.hasOwn(value ?? {}, field)).map(field => [field, value[field]]));
};

export class Sharing {
  constructor({ store, digest, createId, audit = async () => {}, now = Date.now, onEnd = () => {} }) {
    Object.assign(this, { store, digest, createId, audit, now, onEnd });
  }
  async #read() { return { ...EMPTY, ...await this.store.read() }; }
  async #change(act) {
    let result;
    await this.store.change(value => { const next = structuredClone({ ...EMPTY, ...value }); result = act(next); return next; });
    return result;
  }
  #checked(grants) {
    if (!Array.isArray(grants) || !grants.length || grants.some(({ operation, resource, fields = null }) => typeof operation !== 'string' || typeof resource !== 'string' || !operation || !resource
      || [operation, resource].includes('*') || !(fields === null || Array.isArray(fields) && fields.length))) throw new TypeError('A grant names one operation, one resource and its fields');
    return grants.map(({ operation, resource, fields = null }) => ({ operation, resource, fields }));
  }

  /** The secret is returned once and only its digest is kept. The audit is written first: no record, no invitation. */
  async invite({ grants, lastsMs, expiresAt, by }) {
    const id = this.createId(), secret = this.createId() + this.createId(), digest = await this.digest(secret), checked = this.#checked(grants);
    if (!(lastsMs > 0) || !(expiresAt > this.now())) throw new TypeError('An invitation needs an end');
    await this.audit({ event: 'sharing.invited', id, by, grants: checked });
    await this.#change(value => { value.invitations[id] = { digest, grants: checked, lastsMs, expiresAt }; });
    return { id, secret };
  }
  /** Another installation, known by its public key. It has no session to open. */
  async trustPeer({ key, name, grants, expiresAt = NEVER, by }) {
    const id = 'peer-' + (await this.digest(key)).slice(0, 22), checked = this.#checked(grants);
    await this.audit({ event: 'sharing.peer.trusted', id, by, grants: checked });
    await this.#change(value => { value.peers[id] = { key, name, grants: checked, expiresAt }; });
    return id;
  }
  /** Takes back an invitation, a session or a peer. Taking back an invitation also ends the session it opened. */
  async revoke(id, { by } = {}) {
    const ended = await this.#change(value => {
      const sessions = Object.keys(value.sessions).filter(key => key === id || value.sessions[key].invitation === id);
      const found = value.invitations[id] || value.peers[id] ? [id, ...sessions] : sessions;
      for (const key of found) { delete value.invitations[key]; delete value.sessions[key]; delete value.peers[key]; }
      return found;
    });
    for (const key of ended) this.onEnd(key);
    if (ended.length) await this.audit({ event: 'sharing.revoked', id, by });
    return ended.length > 0;
  }
  async list() {
    const { invitations, sessions, peers } = await this.#read();
    const rows = (kind, entries) => Object.entries(entries).map(([id, { grants, expiresAt, name }]) => ({ id, kind, name, grants, expiresAt }));
    return [...rows('invitation', invitations), ...rows('session', sessions), ...rows('peer', peers)];
  }

  // ---- What the gateway asks for ----
  sessions = {
    redeem: async ({ invitation, key, prove }) => {
      const offer = (await this.#read()).invitations[invitation];
      if (!offer || this.now() > offer.expiresAt || !await prove(offer.digest)) return null;
      const id = this.createId(), expiresAt = this.now() + offer.lastsMs;
      await this.audit({ event: 'sharing.opened', id, invitation });
      // Whoever removes the invitation wins. A second attempt finds nothing.
      const won = await this.#change(value => {
        if (value.invitations[invitation]?.digest !== offer.digest) return false;
        delete value.invitations[invitation];
        for (const [old, row] of Object.entries(value.sessions)) if (this.now() > row.expiresAt) delete value.sessions[old];
        value.sessions[id] = { key, invitation, grants: offer.grants, expiresAt };
        return true;
      });
      return won ? { id, key, expiresAt } : null;
    },
    find: async id => {
      const { sessions, peers } = await this.#read(), row = Object.hasOwn(sessions, id) ? sessions[id] : Object.hasOwn(peers, id) ? peers[id] : null;
      return row && { id, key: row.key, expiresAt: row.expiresAt };
    },
  };
  access = {
    decide: async ({ session, operation, resource }) => {
      const { sessions, peers } = await this.#read();
      const grant = (sessions[session.id] ?? peers[session.id])?.grants.find(row => row.operation === operation && row.resource === resource);
      return grant ? { project: value => pick(value, grant.fields) } : null;
    },
  };
}
