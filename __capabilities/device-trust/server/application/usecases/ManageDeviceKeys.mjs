/**
 * The owner's side of device keys: list them, confirm a pending one, revoke one.
 *
 * Confirming makes a key active and revokes any older active key of the same
 * device and purpose (reason `replaced`), so a device holds at most one active key
 * per purpose. Who confirms or revokes is checked by the caller (the API: a
 * household admin; the CLI: whoever runs it on the data).
 *
 * @module device-trust/application/usecases/ManageDeviceKeys
 */

export class ListDeviceKeys {
  #keys;

  constructor({ keys }) {
    if (!keys) throw new TypeError('ListDeviceKeys requires keys');
    this.#keys = keys;
  }

  /** @param {{deviceId?: string|null}} [input] */
  async execute({ deviceId = null } = {}) {
    const keys = await this.#keys.list(deviceId);
    return keys.map((key) => key.summary());
  }

  /** Who marked the device lost and when, or null. */
  lost(deviceId) { return this.#keys.lost(deviceId); }

  /** Whether the device has an active key that satisfies `needs`. */
  async hasActiveKey(deviceId, needs = 'device') {
    const keys = await this.#keys.list(deviceId);
    return keys.some((key) => key.active && key.satisfies(needs));
  }
}

export class ConfirmDeviceKey {
  #keys; #clock; #logger;

  constructor({ keys, clock, logger = null }) {
    if (!keys || !clock) throw new TypeError('ConfirmDeviceKey requires keys and clock');
    this.#keys = keys; this.#clock = clock; this.#logger = logger;
  }

  /** @param {{deviceId: string, keyId: string, by: string}} input */
  async execute({ deviceId, keyId, by }) {
    if (typeof by !== 'string' || !by) return { ok: false, code: 'CONFIRMER_REQUIRED' };
    const keys = await this.#keys.list(deviceId);
    const key = keys.find((k) => k.keyId === keyId);
    if (!key) return { ok: false, code: 'KEY_UNKNOWN' };
    if (key.status !== 'pending') return { ok: false, code: 'KEY_NOT_PENDING', status: key.status };
    const at = new Date(this.#clock.nowMs()).toISOString();
    const confirmed = key.confirm({ by, at });
    const replaced = keys
      .filter((k) => k.active && k.purpose === key.purpose && k.keyId !== keyId)
      .map((k) => k.revoke({ by, at, reason: 'replaced' }));
    await this.#keys.saveAll([confirmed, ...replaced]);
    this.#logger?.info?.('device-trust.key.confirmed', {
      deviceId, keyId, purpose: key.purpose, by, replaced: replaced.map((k) => k.keyId),
    });
    return { ok: true, key: confirmed.summary(), replaced: replaced.map((k) => k.keyId) };
  }
}

export class RevokeDeviceKey {
  #keys; #clock; #logger;

  constructor({ keys, clock, logger = null }) {
    if (!keys || !clock) throw new TypeError('RevokeDeviceKey requires keys and clock');
    this.#keys = keys; this.#clock = clock; this.#logger = logger;
  }

  /** @param {{deviceId: string, keyId: string, by: string, reason?: string}} input */
  async execute({ deviceId, keyId, by, reason = 'revoked' }) {
    const key = await this.#keys.get(deviceId, keyId);
    if (!key) return { ok: false, code: 'KEY_UNKNOWN' };
    if (key.status === 'revoked') return { ok: false, code: 'KEY_ALREADY_REVOKED' };
    const revoked = key.revoke({ by, at: new Date(this.#clock.nowMs()).toISOString(), reason });
    await this.#keys.saveAll([revoked]);
    this.#logger?.info?.('device-trust.key.revoked', { deviceId, keyId, purpose: key.purpose, by, reason });
    return { ok: true, key: revoked.summary() };
  }
}

/**
 * A lost device: its own token is refused everywhere with `device_lost`, nothing it signs is
 * accepted, and its sessions end. It lasts until somebody marks the device found.
 */
export class MarkDeviceLost {
  #keys; #clock; #endAccess; #logger;

  /** @param {{endAccess?: (deviceId: string) => unknown}} deps - ends the sessions and connections it holds */
  constructor({ keys, clock, endAccess = null, logger = null }) {
    if (!keys || !clock) throw new TypeError('MarkDeviceLost requires keys and clock');
    this.#keys = keys; this.#clock = clock; this.#endAccess = endAccess; this.#logger = logger;
  }

  /** @param {{deviceId: string, lost: boolean, by: string}} input */
  async execute({ deviceId, lost, by }) {
    if (typeof by !== 'string' || !by) return { ok: false, code: 'CONFIRMER_REQUIRED' };
    if (typeof lost !== 'boolean') return { ok: false, code: 'INVALID_REQUEST' };
    const held = this.#keys.lost(deviceId);
    if (lost === Boolean(held)) return { ok: true, deviceId, lost: held };
    const mark = lost ? { at: new Date(this.#clock.nowMs()).toISOString(), by } : null;
    await this.#keys.markLost(deviceId, mark);
    this.#logger?.info?.('device-trust.device.lost', { deviceId, lost, by });
    // After the mark: from here nothing the device asks for can open a new one.
    if (lost) await this.#endAccess?.(deviceId);
    return { ok: true, deviceId, lost: mark };
  }
}
