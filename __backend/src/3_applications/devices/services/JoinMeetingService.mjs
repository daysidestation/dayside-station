import { sha256Text } from '#system/utils/sha256.mjs';
import { setTimeout, clearTimeout } from 'node:timers';
import { parseZoomUrl } from '../../../../../__capabilities/device-dispatch/shared/zoomInvite.mjs';

const WAKE_WAIT_MS = 45_000;
const WAKE_POLL_MS = 500;
const realTimers = { set: (fn, ms) => setTimeout(fn, ms), clear: id => clearTimeout(id) };

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function blocked(state) {
  if (state?.allowed !== true) return 'unavailable';
  if (state.busy !== false) return 'busy';
  return null;
}

export class JoinMeetingService {
  #pending = new Map();
  #rooms = new Set();
  constructor({ fleet, launcher, idempotency, inspect, waitReady, now = Date.now, timers = realTimers }) {
    Object.assign(this, { fleet, launcher, idempotency, inspect, waitReady, now, timers });
  }

  async join({ deviceId, url, dispatchId, principalId, authorize }) {
    if (typeof dispatchId !== 'string' || !uuid.test(dispatchId)) return { status: 'invalid' };
    const receipt = status => ({ status, dispatchId });
    if (!parseZoomUrl(url)) return receipt('invalid');
    if (!principalId || !deviceId || await authorize() !== true) return receipt('forbidden');
    const key = JSON.stringify([principalId, deviceId, dispatchId]);
    const fingerprint = sha256Text(new URL(url).href);
    const prior = this.#pending.get(key);
    if (prior) return prior.fingerprint === fingerprint ? prior.promise : receipt('conflict');
    const promise = this.idempotency.runWithIdempotency(key, { fingerprint }, async () => {
      if (this.#rooms.has(deviceId)) return receipt('busy');
      this.#rooms.add(deviceId);
      try {
        let state = await this.inspect(deviceId);
        if (blocked(state)) return receipt(blocked(state));
        const { displayId } = state;
        if (state.power === 'off' && state.wakeable === true) {
          const wake = await this.fleet.powerOn(deviceId, displayId);
          if (wake?.kind !== 'ok') return receipt('unavailable');
          const refusal = await this.#waitForWake(deviceId, displayId);
          if (refusal) return receipt(refusal);
        } else if (state.power === 'on') this.fleet.keepOn(deviceId, displayId);
        state = await this.inspect(deviceId, displayId);
        if (await authorize() !== true) return receipt('forbidden');
        if (blocked(state)) return receipt(blocked(state));
        if (state.power !== 'on') return receipt('unavailable');
        return { ...await this.launcher.openZoom(deviceId, url), dispatchId };
      } catch {
        return receipt('unconfirmed');
      } finally {
        this.#rooms.delete(deviceId);
      }
    }).catch(error => receipt(error?.code === 'IDEMPOTENCY_CONFLICT' ? 'conflict' : 'unconfirmed'));
    this.#pending.set(key, { fingerprint, promise });
    try { return await promise; }
    finally { this.#pending.delete(key); }
  }

  async #waitForWake(deviceId, displayId) {
    const deadline = this.now() + WAKE_WAIT_MS;
    const poll = async () => {
      if (this.waitReady) return (await this.waitReady(deviceId, WAKE_WAIT_MS)) === true ? null : 'unavailable';
      while (this.now() < deadline) {
        const state = await this.inspect(deviceId, displayId);
        const refusal = blocked(state);
        if (refusal) return refusal;
        if (state.power === 'on') return null;
        await new Promise(resolve => { this.timers.set(resolve, WAKE_POLL_MS); });
      }
      return 'unavailable';
    };
    let timer;
    try {
      return await Promise.race([poll(), new Promise(resolve => {
        timer = this.timers.set(() => resolve('unavailable'), WAKE_WAIT_MS);
      })]);
    } finally { this.timers.clear(timer); }
  }
}
