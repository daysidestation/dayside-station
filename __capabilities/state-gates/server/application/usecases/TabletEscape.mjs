import { isApproverPhoneKey, isPresenceDeviceId } from '../../domain/index.mjs';
import { appError } from '../errors.mjs';

const WINDOW_MS = 120_000;
const COOLDOWN_MS = 15_000;
const unavailable = () => appError('Phone approval unavailable', 'PHONE_UNAVAILABLE', 503);

/** Only a verified Approvals handoff can create a decision. Nothing survives restart. */
export class TabletEscape {
  #phone;
  #parents;
  #now;
  #households = new Map();

  constructor({ phone, parents, now }) {
    this.#phone = phone;
    this.#parents = parents;
    this.#now = now;
  }

  // Serialize mutations within each household. Approvals may call back while
  // holding its request lock, so raise, status and withdraw run outside this queue.
  #serial(id, task) {
    if (!this.#households.has(id)) {
      this.#households.set(id, { tablets: new Map(), queue: Promise.resolve() });
    }
    const household = this.#households.get(id);
    const run = household.queue.then(() => {
      const now = this.#now();
      for (const [device, slot] of household.tablets) {
        if (slot.request?.expiresAt <= now) slot.request = null;
        if (!slot.request && slot.retryAt <= now) household.tablets.delete(device);
      }
      return task(household.tablets, now);
    });
    household.queue = run.then(() => {}, () => {});
    return run;
  }

  async #eligible(id, deviceId, parent, signer = null) {
    if (!this.#phone || !isPresenceDeviceId(deviceId)) return false;
    if (this.#phone.configured && !this.#phone.configured(id, deviceId, parent)) return false;
    for (const owned of await this.#phone.devicesOwnedBy(parent)) {
      if (signer && signer.deviceId !== owned) continue;
      if (!signer && this.#phone.canDeliver && !this.#phone.canDeliver(parent, owned, this.#now())) continue;
      const keys = await this.#phone.keysOf(owned);
      if (keys.some(key => isApproverPhoneKey(key) && key.deviceId === owned
        && (!signer || key.keyId === signer.keyId))) return true;
    }
    return false;
  }

  async parentsFor(id, { deviceId }) {
    const parents = [];
    for (const parent of await this.#parents.parentIds(id)) {
      if (await this.#eligible(id, deviceId, parent)) {
        parents.push({ id: parent, name: await this.#parents.displayName(parent) });
      }
    }
    return { parents };
  }

  async ask(id, { deviceId, approverId }) {
    if (!(await this.#parents.parentIds(id)).includes(approverId)
      || !await this.#eligible(id, deviceId, approverId)) {
      throw appError('Admin phone unavailable', 'NO_PHONE', 403);
    }
    const label = await this.#phone.deviceLabel?.(deviceId) || deviceId;
    const request = await this.#serial(id, (tablets, now) => {
      const slot = tablets.get(deviceId);
      if (slot?.retryAt > now) throw appError('Recently asked', 'JUST_ASKED', 429);
      if (slot?.request) throw appError('Already requested', 'ALREADY_OPEN', 409);
      const reserved = { approverId, expiresAt: now + WINDOW_MS };
      tablets.set(deviceId, { request: reserved, retryAt: now + COOLDOWN_MS });
      return reserved;
    });
    try {
      const raised = await this.#phone.raise({
        subjectId: approverId, deviceId,
        item: { contentId: `tablet.escape:${deviceId}`, label: `Exit to Android on ${label} for 5 minutes` },
      });
      return await this.#serial(id, (tablets, now) => {
        if (tablets.get(deviceId)?.request !== request || !raised?.ok
          || typeof raised.requestId !== 'string' || !raised.requestId
          || !Number.isFinite(raised.expiresAt) || raised.expiresAt <= now) throw unavailable();
        request.requestId = raised.requestId;
        request.expiresAt = Math.min(request.expiresAt, raised.expiresAt);
        return { requestId: request.requestId, expiresAt: request.expiresAt };
      });
    } catch {
      await this.#serial(id, tablets => {
        const slot = tablets.get(deviceId);
        if (slot?.request === request) slot.request = null;
      });
      throw unavailable();
    }
  }

  approved(id, { requestId, subjectId, deviceId, approver }) {
    return this.#serial(id, async tablets => {
      const slot = tablets.get(deviceId);
      const request = slot?.request;
      if (!requestId || request?.requestId !== requestId || request.approved) return { ok: false };
      try {
        if (request.approverId === subjectId && approver?.userId === subjectId && approver.biometric === true
          && (await this.#parents.parentIds(id)).includes(subjectId)
          && await this.#eligible(id, deviceId, subjectId, approver)
          && request.expiresAt > this.#now()) {
          request.approved = true;
          return { ok: true };
        }
      } catch { /* Directory or device trust unavailable. */ }
      slot.request = null;
      return { ok: false };
    });
  }

  async take(id, { deviceId, requestId }) {
    const request = await this.#serial(id, tablets => tablets.get(deviceId)?.request);
    if (!requestId || request?.requestId !== requestId) return { state: 'closed' };
    let status;
    if (!request.approved) {
      try { status = await this.#phone.status(requestId); } catch { /* Fail closed. */ }
    }
    return this.#serial(id, tablets => {
      const slot = tablets.get(deviceId);
      if (slot?.request !== request) return { state: 'closed' };
      // Approvals saves 'granted' before it invokes the verified handoff.
      if (!request.approved && ['pending', 'granted'].includes(status)) return { state: 'pending' };
      slot.request = null;
      return { state: request.approved ? 'approved' : 'closed' };
    });
  }

  async cancel(id, { deviceId, requestId }) {
    const ok = await this.#serial(id, tablets => {
      const slot = tablets.get(deviceId);
      if (!requestId || slot?.request?.requestId !== requestId) return false;
      slot.request = null;
      return true;
    });
    if (ok) await this.#phone.withdraw({ deviceId, requestId });
    return { ok };
  }
}
