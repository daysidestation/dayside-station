import { ShutdownState } from '#domains/shutdown/ShutdownState.mjs';
import { composeKioskShutdownPush } from '#domains/shutdown/shutdownPush.mjs';

const laterIso = (a, b) => (Date.parse(a) >= Date.parse(b) ? a : b);

/** Owns activation plus periodic disk→websocket→Portal reconciliation. */
export class ShutdownService {
  #supervision; #repo; #notifier; #policy; #cue; #portal; #timezone; #logger; #scheduleEvery; #cancelSchedule = null; #signature = null; #portalSignature = null; #incidentReporter; #portalDeviceId; #health=null; #incidentReportingError=null; #incidentReporting; #portalJob=null; #clock; #ackSignature=null; #cooldowns; #cooldownSignature='clear'; #running=null; #pending=null; #generation=0;
  constructor({ repo, notifier, getPolicy, cue = null, portal = null, timezone = null, scheduleEvery = null, supervision = null, incidentReporter = null, incidentReporting = null, portalDeviceId = 'portal', cooldowns = null, clock = {now:()=>Date.now()}, logger = console } = {}) {
    if (!repo || !notifier?.publishState || !getPolicy) throw new Error('ShutdownService: repo, notifier, getPolicy required');
    this.#clock=clock;this.#cooldowns=cooldowns;this.#supervision = supervision; this.#incidentReporter=incidentReporter;this.#portalDeviceId=portalDeviceId;
    // 'not-writer' when another backend owns the incident ledger (LedgerWriterGate).
    this.#incidentReporting=incidentReporting??(incidentReporter?'active':'unavailable');
    this.#repo = repo; this.#notifier = notifier; this.#policy = getPolicy; this.#cue = cue; this.#portal = portal; this.#timezone = timezone;
    this.#scheduleEvery = scheduleEvery; this.#logger = logger;
  }
  async activate({ readerId, tagUid, now = this.#clock.now() }) {
    if (this.#supervision) return this.#supervision.activate({readerId,tagUid,now});
    const policy = this.#policy() || {};
    const durationSeconds = Number(policy.durationSeconds) || 1800;
    const state = new ShutdownState({
      locked_at: new Date(now).toISOString(),
      locked_until: new Date(now + durationSeconds * 1000).toISOString(),
      targets: policy.targets || [],
      source: { reader_id: readerId ?? null, tag_uid: tagUid },
    });
    // Not queued behind reconciles (a hung Portal can hold one for its full
    // timeout): save, broadcast and cue now. Bumping the generation makes any
    // reconcile that read the file before this save re-read before it acts.
    await this.#repo.save(state);
    this.#generation += 1;
    this.#notifier.publishState(this.#nfcPayload(state, 'locked', false));
    if (this.#cue?.announce) {
      // The push is a courtesy; the cue (the siren) is not. A compose failure
      // sends the cue without a notification rather than rejecting activate().
      let notification = null;
      try {
        notification = composeKioskShutdownPush({ lockedAt: state.lockedAt, lockedUntil: state.lockedUntil, timezone: this.#timezone });
      } catch (error) {
        this.#logger.warn?.('shutdown.push_compose_failed', { error: error.message });
      }
      Promise.resolve()
        .then(() => this.#cue.announce({ lockedUntil: state.lockedUntil, source: 'nfc-shutdown', notification }))
        .catch((error) => this.#logger.warn?.('shutdown.cue_failed', { error: error.message }));
    }
    // The native push may be slow; it no longer holds up the save, broadcast or cue.
    await this.#syncPortal(this.#portalCommand(state, false, await this.#cooldown(this.#portalDeviceId, now)), now);
    return state;
  }
  async status(target, now = this.#clock.now()) {
    if(this.#supervision)return this.#supervision.status(target);
    const {state,invalid}=await this.#repo.read(),incidents=await this.#incidents();
    const nfc=!!state && state.isActive(now) && (target===null || state.includes(target));
    // A friction cooldown belongs to one device: 'school:portal' -> 'portal' (null -> the Portal).
    const cooldown=await this.#cooldown(target===null?this.#portalDeviceId:String(target).split(':').at(-1),now);
    let lockedUntil=state?.lockedUntil??null;
    if(!invalid && cooldown)lockedUntil=nfc?laterIso(state.lockedUntil,cooldown.lockedUntil):cooldown.lockedUntil;
    return {locked:invalid || nfc || !!cooldown,lockedUntil,invalid,
      source:invalid||nfc?'nfc':cooldown?'friction':null,hold:!!cooldown?.hold,kind:cooldown?.kind??null,timezone:this.#timezone??null,
      enforcement:{incidentReporting:this.#incidentReporting,incidentReportingError:this.#incidentReportingError,consumers:[structuredClone(this.#health??{deviceId:this.#portalDeviceId,capability:'input-lock',acknowledged:false,error:'ACKNOWLEDGEMENT_UNAVAILABLE'})],incidents}};
  }
  async diagnostics(now=this.#clock.now()){
    if(this.#supervision)return this.#supervision.diagnostics();
    return {...await this.status(null,now),mode:'legacy'};
  }
  /** The friction cooldown for one device, or null; a failed read is no cooldown. */
  async #cooldown(deviceId, now) {
    if (!this.#cooldowns?.active) return null;
    try { return (await this.#cooldowns.active(deviceId, now)) ?? null; }
    catch (error) { this.#logger.warn?.('shutdown.cooldowns.read_failed', { deviceId, error: error?.message ?? String(error) }); return null; }
  }
  /** The native Portal command: NFC (or an invalid file) or the Portal's cooldown, whichever holds longer. */
  #portalCommand(state, invalid, cooldown) {
    if (invalid || !cooldown) {
      return { desired: { locked: invalid || !!state, lockedUntil: state?.lockedUntil ?? null }, commandRevision: state ? Date.parse(state.lockedAt) : 0, source: invalid || state ? 'nfc' : null };
    }
    if (!state) return { desired: { locked: true, lockedUntil: cooldown.lockedUntil }, commandRevision: Date.parse(cooldown.lockedAt), source: 'friction' };
    return { desired: { locked: true, lockedUntil: laterIso(state.lockedUntil, cooldown.lockedUntil) }, commandRevision: Date.parse(state.lockedAt), source: 'nfc' };
  }
  /** Broadcast a cooldown starting, changing or ending for the Portal's own target. */
  #publishCooldown(state, invalid, cooldown) {
    const target = `school:${this.#portalDeviceId}`;
    const nfc = invalid || (!!state && state.includes(target));
    const locked = nfc || !!cooldown;
    const lockedUntil = invalid ? (state?.lockedUntil ?? null)
      : cooldown ? (nfc ? laterIso(state.lockedUntil, cooldown.lockedUntil) : cooldown.lockedUntil)
        : (state?.lockedUntil ?? null);
    this.#notifier.publishState({ type: locked ? 'updated' : 'released', locked, lockedUntil: locked ? lockedUntil : null, targets: [target] });
  }
  #nfcPayload(state, type, invalid) {
    return {
      type,
      locked: invalid || !!state,
      lockedUntil: state?.lockedUntil ?? null,
      targets: state?.targets ?? (invalid ? (this.#policy()?.targets || []) : []),
    };
  }
  async #publish(state, type, invalid = false, now = this.#clock.now(), cooldown = null) {
    this.#notifier.publishState(this.#nfcPayload(state, type, invalid));
    await this.#syncPortal(this.#portalCommand(state, invalid, cooldown), now);
  }
  async #syncPortal({ desired, commandRevision, source }, now = this.#clock.now()) {
    const signature = JSON.stringify(desired);
    const previous=this.#health;
    this.#portalSignature=signature;
    if(!previous || previous.commandRevision!==commandRevision || previous.desiredBlocked!==desired.locked)this.#health={deviceId:this.#portalDeviceId,capability:'input-lock',commandRevision,desiredBlocked:desired.locked,requestedAt:now,blocked:false,acknowledged:false,lastContactAt:null,error:null};
    void this.#observe(now);
    if(this.#portalJob?.signature===signature)return this.#portalJob.promise;
    const job={signature,promise:null};
    job.promise=(async()=>{
      const priorError=this.#health?.error??null;
      const health={...this.#health,acknowledged:false,error:null};
      try {
        if(!this.#portal)throw Object.assign(Error('Portal input lock is unavailable'),{code:'CAPABILITY_UNAVAILABLE'});
        const result=await this.#portal.setLockdown(desired);
        if(result?.ok!==true || result?.blocked!==desired.locked)throw Object.assign(Error('Portal input lock is unavailable'),{code:result?.code??'CAPABILITY_UNAVAILABLE',...(result?.detail?{detail:result.detail}:{})});
        health.acknowledged=true;health.blocked=result.blocked;
      } catch(error){
        health.error=error.code??'CONSUMER_UNREACHABLE';
        // The reconciler retries every few seconds, so an unreachable or
        // unconfigured Portal fails every time. Warn when the failure starts or
        // changes; status() keeps reporting it on every read.
        // Nothing to lock, no targets and never an answer: nobody set shutdown up.
        if(health.error!==priorError)this.#logger[desired.locked||this.#ackSignature||this.#policy()?.targets?.length?'warn':'info']?.('shutdown.portal_sync_failed',{error:health.error,...(error.detail?{detail:error.detail}:{})});
      }
      const completedAt=this.#clock.now();
      if(health.acknowledged)health.lastContactAt=completedAt;
      // An older completion may not overwrite evidence for a later window.
      if(this.#portalSignature===signature){
        this.#health=health;
        // Log a landed lock once per change (not each steady re-push); a failure re-arms it.
        if(!health.acknowledged)this.#ackSignature=null;
        else if(this.#ackSignature!==signature){this.#ackSignature=signature;this.#logger.info?.('shutdown.portal_sync_acknowledged',{blocked:health.blocked,lockedUntil:desired.lockedUntil,source:desired.locked?source:null});}
        await this.#observe(completedAt);
      }
    })().finally(()=>{if(this.#portalJob===job)this.#portalJob=null;});
    this.#portalJob=job;return job.promise;
  }
  async #observe(nowMs){try{await this.#incidentReporter?.observe({health:[structuredClone(this.#health)],nowMs});this.#incidentReportingError=null;}catch(error){this.#incidentReportingError='INCIDENT_REPORTING_UNAVAILABLE';this.#logger.warn?.('shutdown.incident.reporting_failed',{error:this.#incidentReportingError,code:error?.code??null,message:error?.message??String(error)});}}
  async #incidents(){try{return await this.#incidentReporter?.incidents?.()??[];}catch{this.#incidentReportingError='INCIDENT_REPORTING_UNAVAILABLE';return [];}}
  /**
   * One reconcile runs at a time and at most one more waits: a call while one
   * is waiting joins it (it has not read anything yet, so it will see the
   * latest state). Without this a Portal that hangs for its full timeout
   * piles up a run per scheduled tick. `now` defaults to the clock when the
   * run starts, not when it was queued.
   */
  reconcile(now) {
    if (this.#supervision) return this.#supervision.reconcile();
    if (this.#pending) return this.#pending;
    const previous = this.#running ?? Promise.resolve();
    let run;
    const started = previous.then(() => {}, () => {}).then(() => {
      if (this.#pending === run) this.#pending = null;
      this.#running = run;
      return this.#reconcileOnce(now ?? this.#clock.now());
    });
    run = started.finally(() => { if (this.#running === run) this.#running = null; });
    this.#pending = run;
    return run;
  }
  async #reconcileOnce(now) {
    let state, invalid, cooldown;
    // An activation during the reads makes them stale: read again before acting.
    for (let attempt = 0; ; attempt += 1) {
      const generation = this.#generation;
      ({ state, invalid } = await this.#repo.read());
      cooldown = await this.#cooldown(this.#portalDeviceId, now);
      if (generation === this.#generation) break;
      if (attempt >= 2) return; // activations keep landing; the next tick reconciles
    }
    const active = state?.isActive(now) ? state : null;
    const signature = invalid ? 'invalid' : active ? `${active.lockedUntil}:${active.targets.join(',')}` : 'clear';
    const cooldownSignature = cooldown ? `${cooldown.lockedAt}:${cooldown.lockedUntil}` : 'clear';
    const nfcChanged = signature !== this.#signature;
    if (nfcChanged) this.#signature = signature;
    if (cooldownSignature !== this.#cooldownSignature) {
      this.#cooldownSignature = cooldownSignature;
      if (nfcChanged) this.#notifier.publishState(this.#nfcPayload(active, active ? 'updated' : 'released', invalid));
      this.#publishCooldown(active, invalid, cooldown);
      await this.#syncPortal(this.#portalCommand(active, invalid, cooldown), now);
    } else if (nfcChanged) {
      await this.#publish(active, active ? 'updated' : 'released', invalid, now, cooldown);
    } else {
      await this.#syncPortal(this.#portalCommand(active, invalid, cooldown), now);
    }
  }
  /** Re-read NFC and cooldown state now (the cooldown service's change hook). */
  refresh() { return this.reconcile(); }
  start() {
    if (this.#cancelSchedule) return;
    if (typeof this.#scheduleEvery !== 'function') return;
    // The timer reconciles already saved locks even when the policy cannot
    // be read. New activations still require a successful policy read.
    let seconds;
    try { seconds = Number(this.#policy()?.reconcileSeconds); }
    catch { this.#logger.warn?.('shutdown.reconcile_interval.unavailable', { fallbackSeconds: 5 }); }
    const intervalMs = (Number.isFinite(seconds) && seconds >= 1 && seconds <= 60 ? seconds : 5) * 1000;
    void this.reconcile().catch((error) => this.#logger.warn?.('shutdown.reconcile_failed', { error: error.message }));
    this.#cancelSchedule = this.#scheduleEvery(intervalMs, () => this.reconcile().catch((error) => this.#logger.warn?.('shutdown.reconcile_failed', { error: error.message })));
  }
  dispose() { this.#cancelSchedule?.(); this.#cancelSchedule = null; }
}
