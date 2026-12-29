import { targetHandle, receipt } from '../../domain/TargetHandle.mjs';
import { delivery } from '../../domain/CommandLane.mjs';
import { targetGateway } from '../ports/ITargetGateway.mjs';
import { CommandQueue, superseded } from '../CommandQueue.mjs';

const denied = Object.freeze({ status: 'denied' });

/** Process-local ownership. The original handle, never a client-provided
 * generation number, is the authority to use or release a target. */
export class AcquireTarget {
  #active = new Map();
  #leaving = new Map();
  #generation = 0;
  #resolve; #gateway; #clock; #logger;

  constructor({ gateway, resolveTarget, clock, logger }) {
    this.#gateway = targetGateway(gateway);
    this.#resolve = resolveTarget;
    this.#clock = clock;
    this.#logger = logger;
  }

  resolve(alias) { return this.#resolve(alias); }

  #valid(record) {
    return record.ctx.current() === true && this.resolve(record.alias) === record.handle.target.device;
  }

  #owner(device) {
    const record = this.#active.get(device);
    if (record && !this.#valid(record)) this.#drop(record);
    return this.#active.get(device);
  }

  available(device, handle) {
    const owner = this.#owner(device);
    return !owner || owner.handle === handle;
  }

  owns(handle) {
    return Boolean(handle?.target && this.#owner(handle.target.device)?.handle === handle);
  }

  acquire(ctx, target, slot, mode = 'exclusive') {
    if (ctx?.current?.() !== true || !target?.device || typeof ctx.authorized !== 'function') return denied;
    const device = this.resolve(target.device);
    const handle = targetHandle(ctx, { ...target, device }, slot, mode, ++this.#generation);
    if (!handle) return denied;
    if (this.#owner(device)) return { status: 'busy' };
    this.#leaving.delete(device);
    this.#active.set(device, { handle, ctx, alias: target.device,
      display: new CommandQueue(this.#clock), controls: new CommandQueue(this.#clock) });
    return handle;
  }

  #drop(record) {
    this.#active.delete(record.handle.target.device);
    record.display.cancelAll();
    record.controls.cancelAll();
  }

  async #allowed(record) {
    if (!this.owns(record.handle)) return false;
    const allowed = await record.ctx.authorized();
    if (!this.owns(record.handle)) return false;
    if (!allowed) this.#drop(record);
    return Boolean(allowed);
  }

  queue(handle, control = false) {
    if (!this.owns(handle)) return null;
    const record = this.#active.get(handle.target.device);
    return control ? record.controls : record.display;
  }

  async present(handle, input) {
    const cue = structuredClone(input);
    const options = delivery(cue);
    const queue = this.queue(handle, options.control);
    if (!queue) return receipt(superseded());
    const record = this.#active.get(handle.target.device);
    const owns = () => this.owns(handle);
    const allowed = () => this.#allowed(record);
    const outcome = await queue.submit({ ...options, task: async pending => {
      const signal = { get cancelled() { return pending.cancelled || !owns(); }, authorized: allowed };
      if (!await allowed() || signal.cancelled) return superseded();
      const result = await this.#gateway.present(handle, cue, signal);
      if (signal.cancelled) return superseded();
      return await allowed() && !signal.cancelled ? result : superseded();
    } });
    return receipt(outcome);
  }

  async observe(handle) {
    if (!this.owns(handle)) return null;
    const record = this.#active.get(handle.target.device);
    if (!await this.#allowed(record)) return null;
    const state = await this.#gateway.observe(handle);
    return await this.#allowed(record) ? state : null;
  }

  /** Give up ownership immediately. A new generation preempts any cleanup
   * still waiting for the old device to wake or acknowledge the command. */
  release(handle, { leave = true, guard } = {}) {
    if (!this.owns(handle)) return false;
    const { device } = handle.target;
    const record = this.#active.get(device);
    this.#drop(record);
    if (!leave) return true;
    this.#leaving.set(device, handle);
    const current = () => this.#leaving.get(device) === handle && this.#valid(record) && (!guard || guard.current());
    const signal = { get cancelled() { return !current(); }, authorized: guard?.authorized ?? record.ctx.authorized };
    void this.#leave(handle, signal);
    return true;
  }

  async #leave(handle, signal) {
    const { device } = handle.target;
    try {
      if (!signal.cancelled) await this.#gateway.release(handle, signal);
    } catch (error) {
      this.#logger?.warn?.('presentation.release.failed', { error: error.message });
    } finally {
      if (this.#leaving.get(device) === handle) this.#leaving.delete(device);
    }
  }
}
