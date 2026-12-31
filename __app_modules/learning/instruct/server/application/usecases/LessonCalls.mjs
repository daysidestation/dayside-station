import { mayAccess } from '../access.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';

const fail = (code, message) => { throw new ApplicationError(message, { code }); };
/** The kind of call each kind of place answers. */
const CALLS = { piano: 'lesson', screen: 'visit', page: 'page-visit' };
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 200;

/**
 * An instructor drops in on a place in the house: a piano, or a screen. Only the instructor's right is checked:
 * whoever is there is visited, signed in or not, and the place's own setting says whether it opens by itself.
 */
export class LessonCalls {
  constructor(deps) { Object.assign(this, deps); }

  bind(ctx) {
    const allow = async action => {
      if (!await mayAccess(this.iam, ctx.identity, [action], { householdId: this.householdId, now: this.clock() })
        || ctx.householdId !== this.householdId) fail('instruct_denied', 'Access denied');
    };
    const caller = () => 'instructor:' + ctx.identity.actor.id;
    const line = () => this.lessonCalls?.line() ?? fail('call_unavailable', 'Calls are not set up on this station.');
    return {
      places: async head => {
        await allow('instruct.calls.read');
        if (head || !this.lessonCalls) return [];
        const service = this.lessonCalls.line();
        const there = async id => Promise.all((this.lessonCalls.peopleAt?.(id) ?? [])
          .map(async person => ({ id: person.id, name: person.name ?? await this.instructorName?.(person.id) ?? null })));
        return Promise.all(this.lessonCalls.places().filter(place => place.answer !== 'off')
          .map(async ({ id, name, location, answer, kind }) => ({ id, name, location, answer, kind, busy: service?.hasActive(id) === true,
            people: await there(id) })));
      },
      start: async ({ deviceId, attemptId, peerId }) => {
        await allow('instruct.calls.write');
        if (![deviceId, attemptId, peerId].every(text)) fail('invalid_program', 'Choose a place.');
        const service = line();
        const place = this.lessonCalls.places().find(row => row.id === deviceId && row.answer !== 'off');
        if (!place) fail('call_unavailable', 'This place does not take calls.');
        const { membership } = ctx.identity;
        const person = membership.storageKey ?? membership.personId ?? null;
        const name = await this.instructorName?.(person) || membership.personId || 'Your teacher';
        const detail = { name, person };
        const result = await service.reserve({ deviceId, attemptId, phonePeerId: peerId, kind: CALLS[place.kind], callerId: caller(),
          detail: { ...detail, answer: place.answer } });
        if (result.kind === 'busy') fail('call_busy', 'This place is already in a call.');
        if (result.kind !== 'ok') fail('call_unavailable', 'This place cannot be reached.');
        const { callId, topic, phoneCredential } = result.body;
        return { callId, attemptId, topic, peerId, credential: phoneCredential, detail };
      },
      resume: async ({ callId }) => {
        await allow('instruct.calls.write');
        if (!text(callId)) fail('invalid_program', 'Choose a call.');
        const { kind, body } = line().resume(callId, caller());
        if (kind !== 'ok') fail('call_unavailable', 'This call is unavailable.');
        const { attemptId, deviceId, topic, phonePeerId, phoneCredential, peerRevision, wasActive, stage, report, detail } = body;
        return { callId, attemptId, deviceId, topic, peerId: phonePeerId, credential: phoneCredential, peerRevision, wasActive, stage, report,
          detail: { name: detail?.name ?? null, person: detail?.person ?? null } };
      },
      leaving: async ({ callId, credential }) => {
        await allow('instruct.calls.write');
        if (!text(callId) || !text(credential)) fail('invalid_program', 'Choose a call.');
        if (line().leaving(callId, caller(), credential).kind !== 'ok') fail('call_unavailable', 'This call is unavailable.');
        return { leaving: true };
      },
      ring: async ({ callId }) => {
        await allow('instruct.calls.write');
        const { kind, body } = await line().wake(callId, caller());
        if (kind === 'ok') return { answered: true };
        return { answered: false, reason: body?.declined ? 'declined' : body?.error ?? 'ended' };
      },
      end: async ({ callId }) => {
        await allow('instruct.calls.write');
        // Ending twice, or after the other end hung up, is still ended.
        await line().end(callId, caller(), 'instructor_left');
        return { ended: true };
      },
    };
  }
}
