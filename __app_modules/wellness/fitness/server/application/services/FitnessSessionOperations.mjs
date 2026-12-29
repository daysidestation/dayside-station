import { SessionId } from '../../domain/value-objects/SessionId.mjs';
import { canonicalSaveId, publicSession } from '../sessionRecords.mjs';
import { endedPayloadFor } from './sessionEndedPayload.mjs';

/** Cohesive session queries/workflows used by the HTTP surface. */
export class FitnessSessionOperations {
  constructor({
    sessions, grouping = null, timelapse = null, renderReceipt = null,
    config = null, onSessionsChanged = null, publications = null, transportIncidents = null, logger = console,
  }) {
    this.sessions = sessions;
    this.transportIncidents = transportIncidents;
    this.grouping = grouping;
    this.timelapse = timelapse;
    this.renderReceipt = renderReceipt;
    this.config = config;
    this.onSessionsChanged = onSessionsChanged;
    this.publications = publications;
    this.logger = logger;
  }

  notifySessionsChanged(change) {
    if (typeof this.onSessionsChanged !== 'function') return;
    try {
      Promise.resolve(this.onSessionsChanged(change)).catch((error) => {
        this.logger.warn?.('fitness.sessions.state-gates-refresh-failed', { error: error?.message });
      });
    } catch (error) {
      this.logger.warn?.('fitness.sessions.state-gates-refresh-failed', { error: error?.message });
    }
  }

  /**
   * Tell the bus a workout has ended, so ring payouts need not wait for the
   * hourly reconcile. Never fails the write that already committed. The event
   * names the household, because a payout ignores another household's workout.
   * @returns {Promise<boolean>} false when the event could not be delivered
   */
  async publishEnded(session, fallbackId, householdId) {
    if (!this.publications?.ended) return true;
    try {
      const payload = endedPayloadFor(session, fallbackId, this.sessions.resolveHouseholdId?.(householdId) ?? householdId);
      if (payload) await this.publications.ended(payload);
      return true;
    } catch (error) {
      this.logger.warn?.('fitness.sessions.ended-publish-failed', { sessionId: fallbackId, error: error?.message });
      return false;
    }
  }

  async dates(householdId) {
    return { dates: await this.sessions.listDates(householdId), household: this.sessions.resolveHouseholdId(householdId) };
  }

  async detail(sessionId, householdId) {
    if (sessionId.startsWith('group:') && this.grouping) {
      const session = await this.grouping.getGroupDetail(sessionId, householdId);
      return session ? { kind: 'group', session } : { kind: 'not_found' };
    }
    const session = await this.sessions.getSession(sessionId, householdId, { decodeTimeline: true });
    if (!session) return { kind: 'not_found' };
    let activities = null;
    if (this.grouping) {
      try { activities = await this.grouping.enrichSession(sessionId, householdId); }
      catch (error) { this.logger.warn?.('fitness.sessions.detail.enrich.error', { sessionId, error: error?.message }); }
    }
    return { kind: 'found', session: publicSession(session), activities };
  }

  async delete(sessionId, householdId) {
    const id = SessionId.sanitize(sessionId) ?? sessionId;
    if (!await this.sessions.getSession(id, householdId)) return { kind: 'not_found' };
    await this.sessions.deleteSession(id, householdId);
    this.notifySessionsChanged({ operation: 'deleted', sessionId: id, householdId });
    this.logger.info?.('fitness.sessions.deleted', { sessionId: id });
    return { kind: 'deleted' };
  }

  async end(requestedId, householdId, endTime) {
    const sessionId = SessionId.sanitize(requestedId) ?? requestedId;
    const session = await this.sessions.endSession(sessionId, householdId, endTime);
    this.notifySessionsChanged({ operation: 'ended', sessionId, householdId });
    await this.publishEnded(session, sessionId, householdId);
    this.logger.info?.('fitness.sessions.finalized', { sessionId, endTime, durationMs: session.durationMs });
    if (this.timelapse) Promise.resolve(this.timelapse.execute({ sessionId, householdId }))
      .then((result) => this.logger.info?.('fitness.timelapse.trigger_done', { sessionId, status: result?.status }))
      .catch((error) => this.logger.error?.('fitness.timelapse.trigger_failed', { sessionId, error: error?.message }));
    return session;
  }

  get receiptAvailable() { return Boolean(this.renderReceipt); }
  async receipt(sessionId) {
    if (!this.renderReceipt) return { kind: 'unconfigured' };
    const result = await this.renderReceipt(sessionId);
    return result ? { kind: 'rendered', bytes: result.canvas.toBuffer('image/png') } : { kind: 'not_found' };
  }

  /**
   * Save a whole session. Once the store has committed, nothing that follows can
   * turn the answer into a failure: what could not be delivered is named in
   * `warnings`.
   * @returns {Promise<{kind: 'forbidden'}|{kind: 'saved', sessionId: string, session: Object, warnings: string[]}>}
   *   `session` is the public projection, without the frame manifest.
   */
  async save({ sessionData, householdId, userAgent }) {
    if (this.config && !this.config.mayWriteSession(householdId, userAgent)) {
      this.logger.warn?.('fitness.sessions.save.blocked', {
        reason: 'client not in session_write_whitelist', userAgent, sessionId: sessionData?.sessionId,
      });
      return { kind: 'forbidden' };
    }
    const sessionId = canonicalSaveId(sessionData);
    // What was stored before: a re-save that changes nothing a payout reads is
    // not news and must not re-settle anyone.
    let before = null;
    try {
      before = await this.sessions.getSession(sessionId, householdId, { decodeTimeline: false });
    } catch (error) {
      this.logger.warn?.('fitness.sessions.save.prior_unreadable', { sessionId, error: error?.message });
    }
    const after = await this.sessions.saveSession({ ...sessionData, sessionId }, householdId);

    const warnings = [];
    this.notifySessionsChanged({ operation: 'saved', sessionId, householdId });
    if (changesEndedFact(before, after) && !await this.publishEnded(after, sessionId, householdId)) warnings.push('ended_event_not_delivered');
    if (this.transportIncidents) {
      try {
        await this.transportIncidents.recordCommitted(after, this.sessions.resolveHouseholdId?.(householdId) ?? householdId);
      } catch {
        // The workout write has already committed; surface the alert failure
        // without representing it as a failed workout save.
        this.logger.warn?.('fitness.transport.alert_record_failed', { householdId });
        warnings.push('transport_alert_not_recorded');
      }
    }
    return { kind: 'saved', sessionId, session: publicSession(after, { omit: ['snapshots'] }), warnings };
  }
}

/**
 * Would `fitness.session.ended` say something new? Who took part, when it
 * started, when it ended and whether it is final all move a payout: a corrected
 * roster pays somebody else, a corrected start can move the workout to another
 * study day. A stored v3 instant is a whole second and the payload's is not, so
 * instants are compared in seconds.
 */
function changesEndedFact(before, after) {
  if (!before?.endTime) return true;
  const roster = (session) => Object.keys(session?.participants ?? {}).sort().join('\n');
  return wholeSecond(before.endTime) !== wholeSecond(after?.endTime)
    || wholeSecond(before.startTime) !== wholeSecond(after?.startTime)
    || (after?.finalized === true && before.finalized !== true)
    || roster(before) !== roster(after);
}

function wholeSecond(value) {
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

export default FitnessSessionOperations;
