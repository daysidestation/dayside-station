import { describe, expect, it, vi } from 'vitest';
import { LessonCalls } from './LessonCalls.mjs';

const identity = { householdId: 'home', actor: { kind: 'account', id: 'adult' }, session: { id: 's' }, evidence: [{ kind: 'session', ref: 's', expiresAt: 9 }],
  membership: { householdId: 'home', accountId: 'adult', personId: 'adult', active: true, ageClass: 'adult', revision: 1, roles: ['admin'] } };
const places = [{ id: 'den', name: 'Den', location: null, answer: 'drop-in', kind: 'piano' }, { id: 'hall', name: 'Hall', location: null, answer: 'off', kind: 'piano' }, { id: 'tv', name: 'TV', location: null, answer: 'ask', kind: 'screen' }];

function setup({ effect = 'allow', service = {} } = {}) {
  const line = {
    hasActive: () => false, end: vi.fn(async () => ({ kind: 'ok' })), wake: vi.fn(async () => ({ kind: 'ok', body: {} })),
    reserve: vi.fn(async () => ({ kind: 'ok', body: { callId: 'c', topic: 't', phoneCredential: 'p', tvCredential: 'secret' } })), ...service,
  };
  const iam = { accessService: { authorize: async () => ({ effect, policyRevision: 1 }) }, revision: () => 1, current: () => true };
  const calls = new LessonCalls({ householdId: 'home', clock: () => 1, iam, instructorName: async () => 'Jordan',
    lessonCalls: { places: () => places, line: () => line, peopleAt: id => (id === 'den' ? [{ id: 'learner', name: 'Alex' }] : []) } });
  return { line, bound: calls.bind({ identity, householdId: 'home' }) };
}
const ask = { deviceId: 'den', attemptId: 'a', peerId: 'phone' };

describe('LessonCalls', () => {
  it('lists only places that take a call, with who is there', async () => {
    expect(await setup().bound.places()).toEqual([{ id: 'den', name: 'Den', location: null, answer: 'drop-in', kind: 'piano', busy: false, people: [{ id: 'learner', name: 'Alex' }] },
      { id: 'tv', name: 'TV', location: null, answer: 'ask', kind: 'screen', busy: false, people: [] }]);
  });
  it('reserves with the piano\'s own answer setting and never gives the piano\'s credential to the caller', async () => {
    const { line, bound } = setup();
    expect(await bound.start(ask)).toEqual({ callId: 'c', attemptId: 'a', topic: 't', peerId: 'phone', credential: 'p', detail: { name: 'Jordan', person: 'adult' } });
    expect(line.reserve).toHaveBeenCalledWith(expect.objectContaining({ kind: 'lesson', deviceId: 'den', callerId: 'instructor:adult',
      detail: { name: 'Jordan', person: 'adult', answer: 'drop-in' } }));
    await bound.start({ ...ask, deviceId: 'tv' });
    expect(line.reserve).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'visit', deviceId: 'tv', detail: { name: 'Jordan', person: 'adult', answer: 'ask' } }));
  });
  it('refuses a piano set to off, one in a call, and anyone without the permission', async () => {
    await expect(setup().bound.start({ ...ask, deviceId: 'hall' })).rejects.toMatchObject({ code: 'call_unavailable' });
    await expect(setup({ service: { reserve: async () => ({ kind: 'busy' }) } }).bound.start(ask)).rejects.toMatchObject({ code: 'call_busy' });
    const denied = setup({ effect: 'deny' });
    for (const run of [() => denied.bound.places(), () => denied.bound.start(ask), () => denied.bound.ring({ callId: 'c' }), () => denied.bound.end({ callId: 'c' })]) {
      await expect(run()).rejects.toMatchObject({ code: 'instruct_denied' });
    }
    expect(denied.line.reserve).not.toHaveBeenCalled();
  });
  it('says why nobody answered', async () => {
    const wake = body => setup({ service: { wake: async () => ({ kind: 'failed', body }) } }).bound.ring({ callId: 'c' });
    expect(await wake({ declined: true })).toEqual({ answered: false, reason: 'declined' });
    expect(await wake({ error: 'no_answer' })).toEqual({ answered: false, reason: 'no_answer' });
    expect(await setup().bound.ring({ callId: 'c' })).toEqual({ answered: true });
  });
});

it('checks call permissions and binds resume and leaving to the instructor', async () => {
  const service = { resume: vi.fn(() => ({ kind: 'not_found' })), leaving: vi.fn(() => ({ kind: 'not_found' })) };
  for (const method of ['resume', 'leaving']) {
    const input = { callId: 'c', credential: 'p' };
    await expect(setup({ effect: 'deny', service }).bound[method](input)).rejects.toMatchObject({ code: 'instruct_denied' });
    expect(service[method]).not.toHaveBeenCalled();
    await expect(setup({ service }).bound[method](input)).rejects.toMatchObject({ code: 'call_unavailable' });
    expect(service[method].mock.calls[0].slice(0, 2)).toEqual(['c', 'instructor:adult']);
  }
});
