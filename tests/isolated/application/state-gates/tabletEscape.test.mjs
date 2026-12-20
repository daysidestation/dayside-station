import { expect, it, vi } from 'vitest';
import { TabletEscape } from '../../../../__capabilities/state-gates/server/application/usecases/TabletEscape.mjs';

const ask = { deviceId: 't', approverId: 'p' };
const ref = { deviceId: 't', requestId: 'r' };

async function pending(fault) {
  let now = 0;
  const parents = { parentIds: () => ['p'], displayName: () => 'Pat' };
  const key = { deviceId: 'f', keyId: 'k', status: 'active', confirmedBy: 'p',
    purpose: 'biometric', userAuth: 'biometric-per-use' };
  const phone = {
    devicesOwnedBy: () => ['f'], keysOf: () => [key], deviceLabel: () => 'Hall tablet',
    raise: vi.fn(async () => ({ ok: true, requestId: 'r', expiresAt: 300_000 })),
    status: () => 'pending', withdraw: vi.fn(),
  };
  const service = new TabletEscape({ phone, parents, now: () => now });
  expect(await service.ask('h', ask)).toEqual({ requestId: 'r', expiresAt: 120_000 });
  const grant = { ...ref, subjectId: 'p', approver: { userId: 'p', deviceId: 'f', keyId: 'k', biometric: true } };
  if (fault === 'revoked') key.status = 'revoked';
  if (fault === 'wrong-owner') phone.devicesOwnedBy = () => [];
  if (fault === 'non-biometric') grant.approver.biometric = false;
  if (fault === 'cancelled') await service.cancel('h', ref);
  if (fault === 'expired') now = 120_000;
  if (fault === 'wrong-subject') grant.subjectId = 'other';
  if (fault === 'former-parent') parents.parentIds = () => [];
  return { service, grant, phone, advance: ms => { now += ms; } };
}

it('consumes once', async () => {
  const { service, grant } = await pending();
  expect((await service.approved('h', grant)).ok).toBe(true);
  const take = () => service.take('h', ref);
  expect((await Promise.all([take(), take()])).filter(x => x.state === 'approved')).toHaveLength(1);
});
it.each(['revoked', 'wrong-owner', 'non-biometric', 'cancelled', 'expired', 'wrong-subject', 'former-parent'])('refuses %s', async fault => {
  const { service, grant } = await pending(fault);
  expect((await service.approved('h', grant)).ok).toBe(false);
});
it('names the tablet and duration and offers only eligible parents', async () => {
  const { service, phone } = await pending();
  expect(phone.raise).toHaveBeenCalledWith(expect.objectContaining({
    item: expect.objectContaining({ label: 'Exit to Android on Hall tablet for 5 minutes' }),
  }));
  expect(await service.parentsFor('h', ask)).toEqual({ parents: [{ id: 'p', name: 'Pat' }] });
  phone.devicesOwnedBy = () => [];
  expect(await service.parentsFor('h', ask)).toEqual({ parents: [] });
});
it('keeps the binding through a poll racing the handoff', async () => {
  const { service, phone, grant } = await pending();
  phone.status = () => 'granted';
  expect(await service.take('h', ref)).toEqual({ state: 'pending' });
  await service.approved('h', grant);
  expect(await service.take('h', { ...ref, deviceId: 'other' })).toEqual({ state: 'closed' });
  expect(await service.take('h', ref)).toEqual({ state: 'approved' });
});
it.each(['denied', null])('closes on status %s', async status => {
  const { service, phone, grant } = await pending();
  phone.status = () => status;
  expect(await service.take('h', ref)).toEqual({ state: 'closed' });
  expect(await service.approved('h', grant)).toEqual({ ok: false });
});
it('withdraws outside the lock and throttles even after cancellation', async () => {
  const { service, phone, grant, advance } = await pending();
  phone.withdraw.mockImplementation(() => service.approved('h', grant));
  await service.cancel('h', ref);
  expect(phone.withdraw).toHaveBeenCalledWith(ref);
  await expect(service.ask('h', ask)).rejects.toMatchObject({ status: 429 });
  advance(15000);
  phone.raise.mockResolvedValue({ ok: true, requestId: 'new', expiresAt: 20000 });
  expect(await service.ask('h', ask)).toEqual({ requestId: 'new', expiresAt: 20000 });
  expect(await service.approved('h', grant)).toEqual({ ok: false });
});
it('offers only configured, reachable phones and never stacks requests', async () => {
  const { service, phone, advance } = await pending();
  advance(15000);
  await expect(service.ask('h', ask)).rejects.toMatchObject({ status: 409 });
  phone.canDeliver = () => false;
  expect(await service.parentsFor('h', ask)).toEqual({ parents: [] });
  await expect(service.ask('h', ask)).rejects.toMatchObject({ status: 403 });
  expect(phone.raise).toHaveBeenCalledTimes(1);
});
