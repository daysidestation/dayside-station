import { describe, expect, it, vi } from 'vitest';
import { mayUse } from './mayUse.mjs';

const write = { action: 'media.write', owner: 'media' };
const member = { householdId: 'home', authIdentity: { householdId: 'home', actor: { kind: 'account', id: 'a' } } };
const runtimeOf = (answer) => ({ accessService: { authorize: vi.fn(async () => { if (answer instanceof Error) throw answer; return { effect: answer }; }) } });

describe('mayUse', () => {
  it('is yes for everyone while permissions are not enforced', async () => {
    const runtime = runtimeOf('deny');
    expect(await mayUse({ runtime, enforced: false }, write)({})).toBe(true);
    expect(runtime.accessService.authorize).not.toHaveBeenCalled();
  });

  it('asks for the permission as the operation itself does', async () => {
    const runtime = runtimeOf('allow');
    expect(await mayUse({ runtime, enforced: true }, write)(member)).toBe(true);
    expect(runtime.accessService.authorize).toHaveBeenCalledWith({ ...member.authIdentity, surface: 'browser' }, 'media.write', { type: 'router', id: 'media', householdId: 'home' });
  });

  it.each([
    ['nobody signed in', 'allow', { householdId: 'home' }], ['another household', 'allow', { ...member, householdId: 'other' }],
    ['a refusal', 'deny', member], ['no answer', new Error('down'), member],
  ])('is no for %s', async (_, answer, req) => {
    expect(await mayUse({ runtime: runtimeOf(answer), enforced: true }, write)(req)).toBe(false);
  });
});
