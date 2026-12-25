/**
 * The real Approvals workflow (a `meeting.join` type: approvers subject, tier high,
 * grant handoff) with the real ScreenLaunchApprovals: an ask raises one card, a
 * biometric press hands the grant off, and the launcher runs once.
 */
import { expect, it, vi } from 'vitest';
import { buildWorkflow, proven } from '../../../../__capabilities/approvals/server/application/usecases/fixtures/fakes.mjs';
import { configDocument } from '../../../../__capabilities/approvals/server/domain/fixtures/approvalTypes.mjs';
import { ScreenLaunchApprovals } from '../../../../__capabilities/state-gates/server/application/usecases/ScreenLaunchApprovals.mjs';

const URL_ = 'https://us02web.zoom.us/j/81234567890?pwd=abc123';
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

function rig() {
  const document = configDocument();
  document.request_types['meeting.join'] = {
    label: 'open a meeting', entitlement: 'meeting.join', grant: 'handoff', subjects: ['user_1', 'user_2'],
    requesters: ['piano'], approvers: 'subject', tier: 'high', expires_after: 'PT10M', deny_message: 'off',
    limits: { open_per_subject: 1 }, conditions: { default_terms: { minutes: 5 } },
  };
  let service;
  const wf = buildWorkflow({
    document,
    devices: { user_1: { device: ['phone'], biometric: ['phone'] }, user_2: { device: ['phone2'], biometric: ['phone2'] } },
    handoffs: { 'meeting.join': grant => service.approved('h', grant) },
  });
  const key = { deviceId: 'phone', keyId: 'bio-1', status: 'active', confirmedBy: 'user_1', purpose: 'biometric', userAuth: 'biometric-per-use' };
  const launch = { accepts: () => true, label: () => 'Living Room TV', run: vi.fn(async () => ({ status: 'launched', observedInFront: true })) };
  let n = 0;
  service = new ScreenLaunchApprovals({
    phone: {
      devicesOwnedBy: id => (id === 'user_1' ? ['phone'] : []), keysOf: () => [key],
      raise: ({ subjectId, deviceId, item }) => wf.raise.execute({ type: 'meeting.join', subjectId, deviceId, item }),
      status: async id => (await wf.store.get(id))?.status ?? null,
      withdraw: input => wf.withdraw.execute(input),
    },
    parents: { parentIds: () => ['user_1'], displayName: () => 'Pat' }, launch, now: () => wf.clock.nowMs(), ids: () => `id-${++n}`,
  });
  return { wf, service, launch };
}
const ask = { deviceId: 'piano', approverId: 'user_1', url: URL_ };

it('one ask, one card without the invitation, one biometric approval, one launch', async () => {
  const { wf, service, launch } = rig();
  const { askId } = await service.ask('h', ask);
  expect(wf.cards).toHaveLength(1);
  expect(wf.cards[0].userId).toBe('user_1');
  expect(JSON.stringify(wf.cards)).not.toMatch(/abc123|zoom/i);
  expect(JSON.stringify(wf.audit.rows)).not.toMatch(/abc123|zoom\.us/i);
  expect(wf.cards[0].request.item.label).toBe('Open a meeting on Living Room TV');
  expect(await service.status('h', { deviceId: 'piano', askId })).toEqual({ state: 'pending' });

  const actionId = `APPROVAL_${wf.cards[0].request.id}_APPROVE`;
  const result = await wf.decide.execute({ actionId, decision: { decision: 'approve', terms: { minutes: 5 } }, actor: proven('user_1', { biometric: true }) });
  expect(result).toEqual({ ok: true, status: 'granted' });
  await tick();
  expect(launch.run).toHaveBeenCalledTimes(1);
  expect(launch.run).toHaveBeenCalledWith(expect.objectContaining({ deviceId: 'piano', url: URL_ }));
  expect(await service.status('h', { deviceId: 'piano', askId })).toEqual({ state: 'launched', observedInFront: true });
});

it('a press without the biometric key opens nothing', async () => {
  const { wf, service, launch } = rig();
  await service.ask('h', ask);
  const actionId = `APPROVAL_${wf.cards[0].request.id}_APPROVE`;
  const result = await wf.decide.execute({ actionId, decision: { decision: 'approve', terms: { minutes: 5 } }, actor: proven('user_1', { biometric: false }) });
  expect(result.ok).toBe(false);
  await tick();
  expect(launch.run).not.toHaveBeenCalled();
});

it('a deny is reported to the page as denied and opens nothing', async () => {
  const { wf, service, launch } = rig();
  const { askId } = await service.ask('h', ask);
  const actionId = `APPROVAL_${wf.cards[0].request.id}_DENY`;
  await wf.decide.execute({ actionId, decision: { decision: 'deny' }, actor: proven('user_1') });
  expect(await service.status('h', { deviceId: 'piano', askId })).toEqual({ state: 'denied' });
  expect(launch.run).not.toHaveBeenCalled();
});

it('an unanswered ask expires with the approval', async () => {
  const { wf, service, launch } = rig();
  const { askId } = await service.ask('h', ask);
  wf.clock.advance(11 * 60_000);
  await wf.expire.execute();
  expect(await service.status('h', { deviceId: 'piano', askId })).toEqual({ state: 'expired' });
  expect(launch.run).not.toHaveBeenCalled();
});
