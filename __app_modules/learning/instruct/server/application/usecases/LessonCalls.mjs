import { mayAccess } from '../access.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';

const fail = (code, message) => { throw new ApplicationError(message, { code }); };
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 200;

/**
 * An instructor calls a piano. Only the instructor's right is checked: whoever is at the piano is taught, signed in
 * or not, and the piano's own setting says whether it opens by itself.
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
      pianos: async head => {
        await allow('instruct.calls.read');
        if (head || !this.lessonCalls) return [];
        const service = this.lessonCalls.line();
        return this.lessonCalls.pianos().filter(piano => piano.answer !== 'off')
          .map(({ id, name, location, answer }) => ({ id, name, location, answer, busy: service?.hasActive(id) === true }));
      },
      start: async ({ deviceId, attemptId, peerId }) => {
        await allow('instruct.calls.write');
        if (![deviceId, attemptId, peerId].every(text)) fail('invalid_program', 'Choose a piano.');
        const service = line();
        const piano = this.lessonCalls.pianos().find(row => row.id === deviceId && row.answer !== 'off');
        if (!piano) fail('call_unavailable', 'This piano does not take calls.');
        const { membership } = ctx.identity;
        const name = await this.instructorName?.(membership.storageKey ?? membership.personId) || membership.personId || 'Your teacher';
        const result = await service.reserve({ deviceId, attemptId, phonePeerId: peerId, kind: 'lesson', callerId: caller(),
          detail: { name, answer: piano.answer } });
        if (result.kind === 'busy') fail('call_busy', 'This piano is already in a call.');
        if (result.kind !== 'ok') fail('call_unavailable', 'This piano cannot be reached.');
        const { callId, topic, phoneCredential } = result.body;
        return { callId, attemptId, topic, peerId, credential: phoneCredential };
      },
      ring: async ({ callId }) => {
        await allow('instruct.calls.write');
        const { kind, body } = await line().wake(callId, caller());
        if (kind === 'ok') return { answered: true };
        return { answered: false, reason: body?.declined ? 'declined' : body?.error ?? 'ended' };
      },
      end: async ({ callId }) => {
        await allow('instruct.calls.write');
        // Ending twice, or after the piano hung up, is still ended.
        await line().end(callId, caller(), 'instructor_left');
        return { ended: true };
      },
    };
  }
}
