import { isApproverPhoneKey } from '../../domain/index.mjs';
import { appError } from '../errors.mjs';

// Kept as long as the approval's own life, so a late press still opens the screen.
const WINDOW_MS = 10 * 60_000;
// A finished ask stays readable by the page that made it this long.
const RESULT_KEEP_MS = 5 * 60_000;
const COOLDOWN_MS = 15_000;
// A request nobody is waiting on any more; its answer is only kept for the page that asked.
const finishedOrExpired = request => request.finishedAt != null || request.state === 'expired';
const unavailable = () => appError('Phone approval unavailable', 'PHONE_UNAVAILABLE', 503);

/**
 * A browser nobody signed in asks an approver to open one invitation on one
 * screen. The invitation stays here, in memory, and never reaches the approval
 * card, the audit or a log. Only a verified Approvals handoff (the asked
 * parent's biometric key, on a phone they still own) opens it, once.
 * Nothing survives a restart.
 *
 * `launch` is the one place that knows what the invitation is:
 *   accepts({deviceId, url}) -> boolean   a valid invitation for a screen that can open it
 *   label(deviceId)          -> string    what the card calls the screen
 *   run({deviceId, url, dispatchId, principalId}) -> {status, observedInFront?}
 */
export class ScreenLaunchApprovals {
  #phone; #parents; #launch; #now; #ids; #logger; #cardLabel;
  #households = new Map();

  constructor({ phone, parents, launch, now, ids, cardLabel = 'Open a meeting on', logger = null }) {
    this.#phone = phone; this.#parents = parents; this.#launch = launch; this.#now = now; this.#ids = ids;
    this.#cardLabel = cardLabel; this.#logger = logger;
  }

  // Serialize mutations within each household. Approvals may call back while
  // holding its request lock, so raise, status and withdraw run outside this queue.
  #serial(id, task) {
    if (!this.#households.has(id)) this.#households.set(id, { screens: new Map(), queue: Promise.resolve() });
    const household = this.#households.get(id);
    const run = household.queue.then(() => {
      const now = this.#now();
      for (const [device, slot] of household.screens) {
        const request = slot.request;
        if (request && !request.approved && request.expiresAt <= now) request.state = 'expired';
        if (request?.finishedAt != null && request.finishedAt + RESULT_KEEP_MS <= now) slot.request = null;
        if (!slot.request && slot.retryAt <= now) household.screens.delete(device);
      }
      return task(household.screens, now);
    });
    household.queue = run.then(() => {}, () => {});
    return run;
  }

  async #eligible(id, deviceId, parent, signer = null) {
    if (!this.#phone) return false;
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

  /** The approvers who can be asked about this screen: configured and with a phone that can approve. */
  async parentsFor(id, { deviceId }) {
    const parents = [];
    for (const parent of await this.#parents.parentIds(id)) {
      if (await this.#eligible(id, deviceId, parent)) {
        parents.push({ id: parent, name: await this.#parents.displayName(parent) });
      }
    }
    return { parents };
  }

  async ask(id, { deviceId, approverId, url }) {
    if (!(await this.#launch.accepts({ deviceId, url }))) throw appError('Not a meeting this screen can open', 'NOT_ACCEPTED', 400);
    if (!(await this.#parents.parentIds(id)).includes(approverId)
      || !await this.#eligible(id, deviceId, approverId)) {
      throw appError('Admin phone unavailable', 'NO_PHONE', 403);
    }
    const label = await this.#launch.label(deviceId) || deviceId;
    const request = await this.#serial(id, (screens, now) => {
      const slot = screens.get(deviceId);
      if (slot?.retryAt > now) throw appError('Recently asked', 'JUST_ASKED', 429);
      if (slot?.request && !finishedOrExpired(slot.request)) throw appError('Already requested', 'ALREADY_OPEN', 409);
      const reserved = {
        askId: this.#ids(), dispatchId: this.#ids(), approverId, url, state: 'pending', expiresAt: now + WINDOW_MS,
      };
      screens.set(deviceId, { request: reserved, retryAt: now + COOLDOWN_MS });
      return reserved;
    });
    const drop = () => this.#serial(id, screens => {
      const slot = screens.get(deviceId);
      if (slot?.request === request) slot.request = null;
    });
    try {
      // The card says only what is asked and where. The invitation is not in it.
      const raised = await this.#phone.raise({
        subjectId: approverId, deviceId, item: { contentId: `meeting.join:${deviceId}`, label: `${this.#cardLabel} ${label}` },
      });
      return await this.#serial(id, (screens, now) => {
        if (screens.get(deviceId)?.request !== request || !raised?.ok
          || typeof raised.requestId !== 'string' || !raised.requestId
          || !Number.isFinite(raised.expiresAt) || raised.expiresAt <= now) throw unavailable();
        request.requestId = raised.requestId;
        request.expiresAt = Math.min(request.expiresAt, raised.expiresAt);
        this.#logger?.info?.('state-gates.screen-launch.asked', { deviceId, approverId });
        return { askId: request.askId, expiresAt: request.expiresAt };
      });
    } catch {
      await drop();
      throw unavailable();
    }
  }

  /**
   * The Approvals handoff. Opens the screen once, only for the exact invitation
   * and screen that were asked, and only on the asked parent's own biometric.
   */
  approved(id, { requestId, subjectId, deviceId, approver }) {
    return this.#serial(id, async screens => {
      const slot = screens.get(deviceId);
      const request = slot?.request;
      if (!requestId || request?.requestId !== requestId || request.approved || request.state !== 'pending') return { ok: false };
      try {
        if (request.approverId === subjectId && approver?.userId === subjectId && approver.biometric === true
          && (await this.#parents.parentIds(id)).includes(subjectId)
          && await this.#eligible(id, deviceId, subjectId, approver)
          && request.expiresAt > this.#now()) {
          request.approved = true;
          request.state = 'opening';
          this.#open(id, deviceId, request);
          return { ok: true };
        }
      } catch { /* Directory or device trust unavailable. */ }
      request.state = 'refused';
      request.finishedAt = this.#now();
      request.url = null;
      return { ok: false };
    });
  }

  // The launch can wake a screen for most of a minute. The press must not wait for it.
  #open(id, deviceId, request) {
    const { url, dispatchId, approverId } = request;
    request.url = null;
    Promise.resolve()
      .then(() => this.#launch.run({ deviceId, url, dispatchId, principalId: JSON.stringify([id, 'approval', approverId]) }))
      .catch(() => ({ status: 'unconfirmed' }))
      .then(result => this.#serial(id, (_screens, now) => {
        // A joining meeting can outlast the screen's front-of-screen check. The intent was delivered, so a
        // launcher that only could not confirm it is not a failure the person should be told about.
        const delivered = result?.status === 'unconfirmed' && ['timeout', 'not_observed'].includes(result.reason);
        const launched = result?.status === 'launched' || delivered;
        request.state = launched ? 'launched' : 'failed';
        request.detail = launched ? { observedInFront: result.observedInFront === true } : { reason: String(result?.reason ?? result?.status ?? 'unconfirmed') };
        request.finishedAt = now;
        this.#logger?.info?.('state-gates.screen-launch.finished', { deviceId, status: request.state, outcome: result?.status ?? null, reason: result?.reason ?? null });
      }));
  }

  /** What the asking page sees; only the page that holds the ask id, on the screen it named. */
  async status(id, { deviceId, askId }) {
    const request = await this.#serial(id, screens => screens.get(deviceId)?.request);
    if (!askId || request?.askId !== askId) return { state: 'closed' };
    if (request.state === 'pending') {
      let status;
      try { status = await this.#phone.status(request.requestId); } catch { /* Stay pending until it expires. */ }
      if (status === 'denied' || status === 'withdrawn') return this.#close(id, deviceId, request, 'denied');
      if ((status === 'expired' || status === null) && request.requestId) return this.#close(id, deviceId, request, 'expired');
    }
    return this.#serial(id, () => ({
      state: request.state === 'refused' ? 'denied' : request.state,
      ...(request.detail ?? {}),
    }));
  }

  #close(id, deviceId, request, state) {
    return this.#serial(id, (screens, now) => {
      if (screens.get(deviceId)?.request === request && !request.approved) {
        request.state = state;
        request.finishedAt = now;
        request.url = null;
      }
      return { state: request.state };
    });
  }

  async cancel(id, { deviceId, askId }) {
    const request = await this.#serial(id, screens => {
      const current = screens.get(deviceId)?.request;
      if (!askId || current?.askId !== askId || current.approved) return null;
      current.state = 'cancelled';
      current.finishedAt = this.#now();
      current.url = null;
      return current;
    });
    if (request?.requestId) await this.#phone.withdraw({ deviceId, requestId: request.requestId });
    return { ok: Boolean(request) };
  }
}
