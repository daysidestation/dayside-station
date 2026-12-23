/**
 * One station, any number of relays: a cloud one, one in the home reached over WireGuard, or both.
 * They share one gateway, so a grant, a repeated request and a revocation mean the same on each.
 */
import { GuestGateway } from './GuestGateway.mjs';
import { RelayLink } from './RelayLink.mjs';

export class Transports {
  #links = new Map(); #next = 0;
  constructor(options) {
    this.options = options;
    this.gateway = new GuestGateway({ ...options, send: message => {
      const at = message.via.indexOf('/');
      return this.#links.get(message.via.slice(0, at))?.link.send({ ...message, via: message.via.slice(at + 1) });
    } });
  }
  /** Returns the ID to remove it by. `onPaired` runs once the relay has accepted the station. */
  add({ relay, relayKey, open, pairingCode = null, onPaired = () => {} }) {
    const id = String(++this.#next), prefix = id + '/', { installation, signer, logger, now } = this.options;
    const link = new RelayLink({ installation, signer, logger, now, relay, relayKey, open, pairingCode,
      receive: message => this.gateway.receive({ ...message, via: prefix + message.via }),
      onState: state => { if (state === 'online') onPaired(); if (state === 'offline') this.gateway.disconnected(prefix); } });
    this.#links.set(id, { link, relay });
    link.start();
    return id;
  }
  states() { return [...this.#links].map(([id, { link, relay }]) => ({ id, relay, state: link.state })); }
  /** Unpairing also makes the relay forget this station. */
  remove(id, { unpair = false } = {}) {
    const row = this.#links.get(id);
    if (!row) return false;
    if (unpair) row.link.unpair();
    row.link.stop();
    this.#links.delete(id);
    return true;
  }
  stop() { for (const id of [...this.#links.keys()]) this.remove(id); }
}
