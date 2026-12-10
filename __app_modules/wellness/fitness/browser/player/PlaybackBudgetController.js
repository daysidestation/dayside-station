import { isRestartFailure } from '../../../../../frontend/src/lib/backendAvailability.mjs';

// Renew this long before the current grant runs out, so the next grant is in
// hand before the old one ends. Without the lead the meter paused the video
// on every 5s grant and resumed it when the server answered (2026-10-18..20:
// a child's video was paused ~2.2s of every 5s).
const RENEW_LEAD_MS = 2000;
// Nothing to meter: poll only to keep the view (remaining time) fresh. Every
// observation is a durable write server-side; policy changes still observe at once.
const IDLE_POLL_MS = 60000;
// A budget read that has not answered by now counts as failed (status
// 'unavailable', retried every 2s), so the screen explains itself instead of
// sitting on "Checking playback allowance…" behind a request that never returns.
export const OBSERVE_TIMEOUT_MS = 8000;
// A roster change mid-playback (the supervisor's strap dropping) asks for a
// grant while the video keeps playing; time played meanwhile is charged to it.
const BRIDGE_MS = 5000;

/** Native-media meter. Durable grants are the only source of unattended time. */
export class PlaybackBudgetController {
  constructor({ deviceId, streamId, now, observe, publish, logger, queueResume = work => work() }) {
    Object.assign(this, { deviceId, streamId, now, observe, publish, logger, queueResume });
    this.input = {}; this.sequence = 0; this.grants = []; this.used = 0;
    this.last = now(); this.playing = false; this.manualPause = false;
    this.pending = Promise.resolve(); this.busy = false; this.dirty = false;
    this.retry = null; this.view = null; this.disposed = false; this.holding = false;
    this.nextPoll = 0; this.expectedPauses = 0; this.bridgeSeq = 0; this.bridgeUntil = null; this.bridged = 0; this.hardDirty = false;
    this.exemptContentId = null;
    this.revision = 0; this.grantRevision = 0; this.timeouts = 0; this.retryAfter = 0;
  }
  // An admin fingerprint override (input.override) lifts the meter for the
  // current item, exactly like a supervisor joining.
  metered() { return !!this.input.matching && !this.input.supervised && this.input.hasSubject !== false && !this.input.override; }
  // A claimed reward episode (the server's view names it in exemptContentId) is
  // never metered: no hold, no grant, no pause. The server only judges the
  // exemption on an observation that asks for a grant, so the last such answer
  // for this content stands until the content changes or the server says otherwise.
  rewarded() { return this.exemptContentId != null && this.exemptContentId === this.input.contentId; }
  eligible() { return this.metered() && !this.rewarded(); }
  valid() { return this.grantRevision === this.revision && this.grants.length > 0 && this.grants.length === (this.requiredGrants ?? this.grants.length) && this.grants.every(g => this.used < g.ms && this.now() < g.deadline); }
  // May playback continue? A grant in hand; one on its way after a roster
  // change; or the day used up but the supervisor only just dropped
  // (input.supervisorRecent), so a flickering strap cannot pause the video.
  covered() {
    if (this.valid()) return true;
    if (this.bridgeUntil != null && this.now() < this.bridgeUntil) return true;
    return !!this.input.supervisorRecent && !this.retry && !!this.view?.policies?.some(p => p.expired);
  }
  state() {
    const eligible = this.eligible();
    const valid = this.covered();
    const expired = this.view?.policies?.some(p => p.expired) && !valid;
    const status = !eligible ? (this.input.override ? 'overridden' : this.input.supervised ? 'supervised' : this.rewarded() ? 'reward' : 'inactive')
      : valid ? 'ready' : this.retry ? 'unavailable' : expired ? 'exhausted' : 'checking';
    // Another hold owns the screen (exercise governance lock, voice memo): no
    // grant is asked for while it holds, so "checking" would never end. The
    // media stays held here; the budget cover stays down so that hold's own
    // screen (and its unlock) is what the rider sees. 2026-11-10: the budget
    // cover sat over a governance lock as "Checking playback allowance…".
    const heldElsewhere = eligible && !this.input.canPlay && status === 'checking';
    return {
      blocked: eligible && !valid && !heldElsewhere && (!this.manualPause || expired || !!this.retry),
      status: heldElsewhere ? 'held' : status,
      remainingMs: Math.min(...(this.view?.policies?.map(p => p.remainingMs) ?? [0]))
        + (this.valid() ? Math.max(0, Math.min(...this.grants.map(g => g.ms)) - this.used) : 0),
      generation: this.view?.generation ?? 0,
    };
  }
  emit() {
    if (this.disposed) return;
    const next = this.state();
    if (next.status !== this.lastStatus || next.blocked !== this.lastBlocked) {
      const level = next.blocked !== this.lastBlocked ? 'info' : 'debug';
      this.logger?.[level]?.('fitness.playback_budget.status', {
        from: this.lastStatus ?? null, to: next.status, blocked: next.blocked,
        canPlay: this.input.canPlay !== false, override: !!this.input.override,
      });
      this.lastStatus = next.status; this.lastBlocked = next.blocked;
    }
    this.publish(next);
  }
  account() {
    const now = this.now();
    if (this.playing && this.eligible() && this.input.canPlay && this.grants.length) {
      const end = Math.min(now, ...this.grants.map(g => g.deadline));
      this.used = Math.min(Math.min(...this.grants.map(g => g.ms)), this.used + Math.max(0, end - this.last));
    } else if (this.playing && this.eligible() && this.input.canPlay && this.bridgeUntil != null) {
      this.bridged += Math.max(0, Math.min(now, this.bridgeUntil) - this.last);
    }
    this.last = now;
  }
  hold() {
    this.holding = true;
    if (this.input.media?.paused === false) this.expectedPauses += 1;
    this.input.media?.pause?.();
    this.holding = false; this.playing = false;
  }
  bind(media) {
    this.unbind?.(); this.expectedPauses = 0;
    if (!media) { this.unbind = null; return; }
    const listen = (name, handler) => { media.addEventListener(name, handler); return () => media.removeEventListener(name, handler); };
    const stops = [
      listen('play', () => {
        this.manualPause = false;
        if (!this.eligible()) return;
        if (!this.covered() || !this.input.canPlay) { this.resume = true; this.hold(); this.request(); }
      }),
      listen('playing', () => {
        if (media.paused || media.seeking || media.readyState < 3) return;
        this.account();
        if (this.eligible() && (!this.covered() || !this.input.canPlay)) { this.resume = true; this.hold(); this.request(); return; }
        this.playing = true; this.last = this.now();
      }),
      ...['waiting', 'seeking', 'pause', 'ended', 'emptied'].map(event => listen(event, () => {
        if (event === 'pause' && this.expectedPauses > 0) { this.expectedPauses -= 1; return; }
        this.account(); this.playing = false;
        if (this.holding) return;
        if (event === 'pause' && this.input.canPlay && this.eligible()) this.manualPause = true;
        if (this.grants.length) this.request(false);
      })),
    ];
    this.unbind = () => stops.forEach(stop => stop());
  }
  update(input) {
    this.account();
    const changed = this.input.contentId !== input.contentId || this.input.media !== input.media;
    const policyChanged = this.input.supervised !== input.supervised || this.input.hasSubject !== input.hasSubject || this.input.canPlay !== input.canPlay
      || !!this.input.override !== !!input.override
      || !!this.input.supervisorRecent !== !!input.supervisorRecent
      || this.input.matching !== input.matching || JSON.stringify(this.input.participantIds) !== JSON.stringify(input.participantIds)
      || JSON.stringify(this.input.guestIds ?? []) !== JSON.stringify(input.guestIds ?? []);
    const mediaChanged = this.input.media !== input.media;
    // Only who is on the roster changed: never pause for that alone.
    const rosterOnly = policyChanged && !changed && !!this.input.canPlay && !!input.canPlay
      && this.input.matching === input.matching && !!this.input.override === !!input.override
      && input.media?.paused === false;
    const supervisorLeft = !!this.input.supervised && !input.supervised;
    if (changed) this.revision++;
    this.input = input;
    if (mediaChanged) this.bind(input.media);
    if (changed) { this.manualPause = false; this.resume = true; this.playing = false; }
    if (this.input.contentId !== this.exemptContentId) this.exemptContentId = null;
    if (rosterOnly && this.eligible() && !this.valid() && (supervisorLeft || this.input.hasSubject !== false) && this.bridgeUntil == null) {
      this.bridgeUntil = this.now() + BRIDGE_MS;
      this.bridgeSeq = this.sequence;
    }
    if (this.eligible() && (!this.covered() || !input.canPlay)) {
      // Remember it was playing: after hold() request() can no longer tell.
      if (input.media?.paused === false) this.resume = true;
      this.hold();
    }
    if (rosterOnly && this.covered()) this.request(true, { renew: true });
    else if (rosterOnly && !this.eligible()) this.request(true, { renew: true });
    else if (changed || policyChanged) { this.bridgeUntil = null; this.request(); }
    this.emit();
  }
  remainingGrantMs() {
    if (!this.grants.length) return 0;
    const now = this.now();
    return Math.min(...this.grants.map(g => Math.min(g.ms - this.used, g.deadline - now)));
  }
  // Settle and re-grant without pausing: playback keeps spending the current
  // grant while the request is in flight, and whatever it spends after the
  // settlement snapshot is carried onto the new grant, so no played time goes
  // unmetered. If the old grant runs out first, tick() holds as usual.
  renew() {
    if (this.disposed || this.busy) return;
    return this.request(true, { renew: true });
  }
  request(allowGrant = true, { renew = false } = {}) {
    if (this.disposed && allowGrant) return;
    if (this.busy || (!this.disposed && this.now() < this.retryAfter)) { this.dirty = true; if (!renew) this.hardDirty = true; return; }
    this.busy = true;
    this.account();
    // The server caches a charged receipt by sequence. Even disposal must
    // replay that exact observation before settling any in-flight spending.
    renew = this.retry?.renew ?? renew;
    const wasPlaying = this.playing || this.input.media?.paused === false;
    if (!renew && (this.grants.length || this.eligible())) this.hold();
    if (!renew) this.resume = this.resume || wasPlaying;
    const usedAtRequest = this.retry?.usedAtRequest ?? this.used;
    const settlements = this.grants.map(g => ({ id: g.id, localDate: g.localDate, playedMs: Math.min(g.ms, Math.round(this.used)) }));
    const body = this.retry?.body ?? {
      deviceId: this.deviceId, streamId: this.streamId, sequence: ++this.sequence,
      expectedGeneration: this.view?.generation,
      participantIds: this.input.participantIds ?? [], guestIds: this.input.guestIds ?? [], contentId: this.input.contentId ?? null,
      // A rewarded item still asks, so the server keeps confirming the exemption.
      requestGrant: allowGrant && this.metered() && this.input.canPlay && !this.manualPause,
      settlements,
      // Kept for older API consumers and diagnostics; the server settles once.
      previousGrantId: settlements[0]?.id, previousGrantDate: settlements[0]?.localDate, playedMs: settlements[0]?.playedMs,
    };
    if (!renew) { this.grants = []; this.used = 0; this.emit(); }
    const revision = this.retry?.revision ?? this.revision;
    const timeout = new Error('observe timed out');
    // Each attempt is timed on its own: a replayed receipt carries a fresh serverNow.
    const started = this.now();
    let timer = null;
    const answer = Promise.race([
      Promise.resolve().then(() => this.observe(body)),
      new Promise((_, reject) => { timer = setTimeout(() => reject(timeout), OBSERVE_TIMEOUT_MS); }),
    ]).finally(() => clearTimeout(timer));
    this.pending = answer.then(view => {
      this.account();
      const stale = this.bridgeUntil != null && body.sequence <= this.bridgeSeq;
      const carried = renew ? Math.max(0, this.used - usedAtRequest) + (stale ? 0 : this.bridged) : 0;
      if (!stale) { this.bridged = 0; this.bridgeUntil = null; }
      this.retry = null;
      const current = revision === this.revision && !this.disposed;
      if (current) this.view = view;
      this.requiredGrants = view.policies.length;
      if (current && body.requestGrant && body.contentId === this.input.contentId) this.exemptContentId = view.exemptContentId ?? null;
      this.grants = view.policies.filter(p => p.grant).map(p => ({ ...p.grant,
        deadline: started + Math.max(0, p.grant.expiresAt - view.serverNow),
      }));
      this.grantRevision = revision;
      this.retryAfter = 0;
      if (this.timeouts) {
        this.logger?.info?.('fitness.playback_budget.observe_recovered', {
          timeouts: this.timeouts, elapsedMs: this.now() - this.outageStarted, renew, sequence: body.sequence,
        });
        this.timeouts = 0;
      }
      this.used = this.grants.length ? Math.min(carried, ...this.grants.map(g => g.ms)) : 0;
      if (!current) return;
      if (renew && !this.covered() && this.eligible()) {
        if (this.input.media?.paused === false) this.resume = true;
        this.hold();
      }
      this.last = this.now();
      this.nextPoll = this.now() + (this.eligible() || this.grants.length ? 5000 : IDLE_POLL_MS);
      this.emit();
      this.queueResume(() => { if (revision === this.revision) this.tryResume(); });
    }).catch(error => {
      this.account();
      this.bridgeUntil = null;
      if (error === timeout) {
        if (!this.timeouts) this.outageStarted = started;
        this.timeouts++;
      }
      if ((error !== timeout || this.timeouts === 1) && !isRestartFailure(error)) { // a restarting server is logged once, by the shared episode
        this.logger?.warn?.('fitness.playback_budget.unavailable', { message: error.message, renew, sequence: body.sequence });
      }
      this.retryAfter = this.now() + 2000;
      this.retry = { body, revision, usedAtRequest, renew };
      this.nextPoll = this.retryAfter;
      if (renew && this.eligible() && !this.covered()) {
        if (this.input.media?.paused === false) this.resume = true;
        this.hold();
      }
      this.emit();
    }).finally(() => {
      this.busy = false;
      if (!this.disposed && !this.retry && this.now() >= this.retryAfter) this.flushDirty();
    });
    return this.pending;
  }
  flushDirty() {
    if (!this.dirty) return;
    const renew = !this.hardDirty && (!this.eligible() || this.covered()) && this.input.media?.paused === false;
    this.dirty = false; this.hardDirty = false;
    this.request(true, { renew });
  }
  tryResume() {
    if (!this.disposed && this.resume && !this.manualPause && this.input.canPlay && (!this.eligible() || this.covered())) {
      this.resume = false;
      this.input.media?.play?.()?.catch?.(() => {});
    }
  }
  tick() {
    if (this.disposed) return;
    this.account();
    if (this.eligible() && !this.covered()) {
      if (this.input.media?.paused === false) this.resume = true;
      this.hold();
    }
    if (!this.busy && this.now() >= this.retryAfter) {
      if (this.dirty && !this.retry) this.flushDirty();
      else if (this.valid() && !this.retry && (this.remainingGrantMs() <= RENEW_LEAD_MS || this.now() >= this.nextPoll)) this.renew();
      else if (this.eligible() && !this.valid() && this.covered()) { if (this.now() >= this.nextPoll) this.renew(); }
      else if ((this.grants.length && !this.valid()) || this.now() >= this.nextPoll) this.request();
    }
    this.emit();
  }
  async dispose() {
    this.account(); this.disposed = true; this.unbind?.();
    await this.pending;
    if (this.retry) {
      await this.request(false);
      if (this.retry) return;
    }
    await this.request(false);
  }
}
