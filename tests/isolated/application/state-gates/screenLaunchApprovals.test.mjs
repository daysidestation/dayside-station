import { expect, it, vi } from 'vitest';
import { ScreenLaunchApprovals } from '../../../../__capabilities/state-gates/server/application/usecases/ScreenLaunchApprovals.mjs';

const URL_ = 'https://example.zoom.us/j/81234567890?pwd=SECRETPASS';
const ask = { deviceId: 'tv', approverId: 'p', url: URL_ };
const ref = { deviceId: 'tv', askId: 'ask-1' };
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

async function pending(fault) {
  let now = 0;
  let n = 0;
  const parents = { parentIds: () => ['p'], displayName: () => 'Pat' };
  const key = { deviceId: 'f', keyId: 'k', status: 'active', confirmedBy: 'p', purpose: 'biometric', userAuth: 'biometric-per-use' };
  const phone = {
    devicesOwnedBy: () => ['f'], keysOf: () => [key],
    raise: vi.fn(async () => ({ ok: true, requestId: 'r', expiresAt: 600_000 })),
    status: () => 'pending', withdraw: vi.fn(),
  };
  const launch = {
    accepts: vi.fn(() => true), label: () => 'Living Room TV',
    run: vi.fn(async () => ({ status: 'launched', observedInFront: true })),
  };
  const logs = [];
  const logger = { info: (...a) => logs.push(a), warn: (...a) => logs.push(a) };
  const service = new ScreenLaunchApprovals({ phone, parents, launch, now: () => now, ids: () => `ask-${++n}`, logger });
  const asked = await service.ask('h', ask);
  const grant = { requestId: 'r', subjectId: 'p', deviceId: 'tv', approver: { userId: 'p', deviceId: 'f', keyId: 'k', biometric: true } };
  if (fault === 'revoked') key.status = 'revoked';
  if (fault === 'wrong-owner') phone.devicesOwnedBy = () => [];
  if (fault === 'other-key') grant.approver.keyId = 'other';
  if (fault === 'non-biometric') grant.approver.biometric = false;
  if (fault === 'cancelled') await service.cancel('h', ref);
  if (fault === 'expired') now = 600_000;
  if (fault === 'wrong-subject') { grant.subjectId = 'other'; grant.approver.userId = 'other'; }
  if (fault === 'other-approver') grant.approver.userId = 'other';
  if (fault === 'former-parent') parents.parentIds = () => [];
  if (fault === 'other-screen') grant.deviceId = 'other-tv';
  return { service, grant, phone, launch, logs, asked, advance: ms => { now += ms; } };
}

it('opens the exact invitation on the exact screen once, only after the biometric check', async () => {
  const { service, grant, launch, asked } = await pending();
  expect(asked).toEqual({ askId: 'ask-1', expiresAt: 600_000 });
  expect(launch.run).not.toHaveBeenCalled();
  expect(await service.approved('h', grant)).toEqual({ ok: true });
  expect(await service.approved('h', grant)).toEqual({ ok: false }); // single use
  await tick();
  expect(launch.run).toHaveBeenCalledTimes(1);
  expect(launch.run).toHaveBeenCalledWith({ deviceId: 'tv', url: URL_, dispatchId: 'ask-2', principalId: expect.any(String) });
  expect(await service.status('h', ref)).toEqual({ state: 'launched', observedInFront: true });
});

it.each(['revoked', 'wrong-owner', 'other-key', 'non-biometric', 'cancelled', 'expired', 'wrong-subject', 'other-approver', 'former-parent', 'other-screen'])(
  'never opens the screen for %s', async fault => {
    const { service, grant, launch } = await pending(fault);
    expect((await service.approved('h', grant)).ok).toBe(false);
    await tick();
    expect(launch.run).not.toHaveBeenCalled();
  });

it('keeps the invitation off the card, the audit and the logs', async () => {
  const { phone, logs } = await pending();
  const raised = JSON.stringify(phone.raise.mock.calls);
  expect(phone.raise).toHaveBeenCalledWith({
    subjectId: 'p', deviceId: 'tv', item: { contentId: 'meeting.join:tv', label: 'Open a meeting on Living Room TV' },
  });
  expect(raised).not.toContain('SECRETPASS');
  expect(raised).not.toContain('zoom');
  expect(JSON.stringify(logs)).not.toContain('SECRETPASS');
});

it('answers a failed launch as failed, with the reason, and forgets the invitation', async () => {
  const { service, grant, launch } = await pending();
  launch.run.mockResolvedValue({ status: 'busy' });
  await service.approved('h', grant);
  await tick();
  expect(await service.status('h', ref)).toEqual({ state: 'failed', reason: 'busy' });
});

it('does not let the press wait for a slow launch', async () => {
  const { service, grant, launch } = await pending();
  launch.run.mockReturnValue(new Promise(() => {}));
  expect(await service.approved('h', grant)).toEqual({ ok: true });
  expect(await service.status('h', ref)).toEqual({ state: 'opening' });
});

it('reports a denied, expired or unknown request, and only to the page holding the ask id', async () => {
  const { service, phone } = await pending();
  expect(await service.status('h', ref)).toEqual({ state: 'pending' });
  expect(await service.status('h', { ...ref, askId: 'guess' })).toEqual({ state: 'closed' });
  expect(await service.status('h', { ...ref, deviceId: 'other-tv' })).toEqual({ state: 'closed' });
  phone.status = () => 'denied';
  expect(await service.status('h', ref)).toEqual({ state: 'denied' });
});

it('rate limits: one open ask per screen, then a 15 s cooldown', async () => {
  const { service, phone, advance } = await pending();
  await expect(service.ask('h', ask)).rejects.toMatchObject({ code: 'JUST_ASKED', status: 429 });
  advance(15_000);
  await expect(service.ask('h', ask)).rejects.toMatchObject({ code: 'ALREADY_OPEN', status: 409 });
  await service.cancel('h', ref);
  expect(phone.withdraw).toHaveBeenCalledWith({ deviceId: 'tv', requestId: 'r' });
  phone.raise.mockResolvedValue({ ok: true, requestId: 'r2', expiresAt: 700_000 });
  expect(await service.ask('h', ask)).toMatchObject({ askId: 'ask-3' });
});

it('refuses an invitation or screen the launcher does not accept, and a parent with no phone', async () => {
  const { service, launch, phone } = await pending();
  launch.accepts.mockReturnValue(false);
  await expect(service.ask('h', { ...ask, deviceId: 'other' })).rejects.toMatchObject({ code: 'NOT_ACCEPTED', status: 400 });
  launch.accepts.mockReturnValue(true);
  await expect(service.ask('h', { ...ask, approverId: 'someone' })).rejects.toMatchObject({ code: 'NO_PHONE', status: 403 });
  phone.devicesOwnedBy = () => [];
  expect(await service.parentsFor('h', { deviceId: 'tv' })).toEqual({ parents: [] });
});

it('releases the slot when the approval cannot be raised', async () => {
  const { service, phone, advance } = await pending();
  await service.cancel('h', ref);
  advance(15_000);
  phone.raise.mockResolvedValue({ ok: false, code: 'TYPE_NOT_WIRED' });
  await expect(service.ask('h', ask)).rejects.toMatchObject({ code: 'PHONE_UNAVAILABLE', status: 503 });
  advance(15_000);
  phone.raise.mockResolvedValue({ ok: true, requestId: 'r3', expiresAt: 900_000 });
  expect(await service.ask('h', ask)).toMatchObject({ askId: expect.any(String) });
});
