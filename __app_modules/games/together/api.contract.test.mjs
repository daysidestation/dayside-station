import { expect, it } from 'vitest';
import { pianoChessFixture, gamesPrefix, pianoOwner, togetherOwner } from '../../../tests/_lib/api-contract/pianoChessFixture.mjs';
import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import { observeAccountRefusals } from '../../../tests/_lib/api-contract/observeAccountRefusals.mjs';

const root = gamesPrefix + '/together';
const mother = { id: 'mother', name: 'Mother', guest: false };
const invite = (over = {}) => ({ title: 'chess', from: { screenId: 'piano', player: { ...mother, color: 'b' } }, to: 'office-tv', ...over });

it('invites one screen from another, and protects every read and write', async () => {
  const { call, auth, validate, validateSuccess, compiled, operations, app, runtime, together, togetherStarts } =
    await pianoChessFixture({ owner: togetherOwner });
  await observeAccountRefusals({ app, runtime, operations });

  // Nothing is read or changed without a sign-in.
  await call.get(root + '/lobby?title=chess&screenId=piano').expect(401);
  await call.get(root + '/screens/office-tv').expect(401);
  await call.post(root + '/invitations').send(invite()).expect(401);
  expect(together.forScreen('office-tv').shown).toBeNull();

  const lobby = await auth(call.get(root + '/lobby?title=chess&screenId=piano')).expect(200);
  validateSuccess('get', root + '/lobby', undefined, lobby);
  expect(lobby.body.lobby.invite.map(({ screenId, available }) => [screenId, available]))
    .toEqual([['office-tv', true], ['den', false]]);
  expect(lobby.body.lobby.invite[1].because).toBe('The den is off');
  const head = await auth(call.head(root + '/lobby?title=chess&screenId=piano')).expect(200);
  observeOutcome(operations.find(row => row.operation === 'HEAD ' + root + '/lobby').operationId, 'positive', head);
  validate('get', root + '/lobby', undefined, await auth(call.get(root + '/lobby?title=go&screenId=piano')).expect(400));

  const body = invite();
  const made = await auth(call.post(root + '/invitations')).send(body).expect(200);
  validateSuccess('post', root + '/invitations', body, made);
  expect(made.body.invitation).toMatchObject({ state: 'waiting', to: { screenName: 'Office' } });
  const unavailable = await auth(call.post(root + '/invitations')).send(invite({ to: 'den' })).expect(409);
  validate('post', root + '/invitations', invite({ to: 'den' }), unavailable);
  expect(unavailable.body).toMatchObject({ error: 'screen_unavailable', why: 'off' });
  const unknown = await auth(call.post(root + '/invitations')).send(invite({ to: 'nowhere' })).expect(404);
  validate('post', root + '/invitations', invite({ to: 'nowhere' }), unknown);

  const queue = await auth(call.get(root + '/screens/office-tv')).expect(200);
  validateSuccess('get', root + '/screens/{screenId}', undefined, queue);
  expect(queue.body).toMatchObject({ shown: { id: made.body.invitation.id }, queued: 0, out: null });
  const queueHead = await auth(call.head(root + '/screens/office-tv')).expect(200);
  observeOutcome(operations.find(row => row.operation === 'HEAD ' + root + '/screens/:screenId').operationId, 'positive', queueHead);

  // Only the invited screen answers; the inviter may cancel.
  const id = made.body.invitation.id;
  const wrong = await auth(call.post(root + '/invitations/' + id + '/answer')).send({ by: 'piano', play: true }).expect(409);
  expect(wrong.body.error).toBe('wrong_screen');
  expect(togetherStarts).toEqual([]);
  const answer = { by: 'office-tv', play: true, invitee: { id: 'dad', name: 'Dad', guest: false } };
  const accepted = await auth(call.post(root + '/invitations/' + id + '/answer')).send(answer).expect(200);
  validateSuccess('post', root + '/invitations/{id}/answer', answer, accepted);
  expect(accepted.body.invitation).toMatchObject({ state: 'accepted', gameId: 'live-together' });
  expect(togetherStarts).toHaveLength(1);
  expect(togetherStarts[0].inviter).toMatchObject({ screenId: 'piano', player: { color: 'b' } });
  const again = await auth(call.post(root + '/invitations/' + id + '/answer')).send(answer).expect(409);
  validate('post', root + '/invitations/{id}/answer', answer, again);
  expect(togetherStarts).toHaveLength(1);

  const second = await auth(call.post(root + '/invitations')).send(invite()).expect(200);
  const cancel = { by: 'piano' };
  const cancelled = await auth(call.post(root + '/invitations/' + second.body.invitation.id + '/cancel')).send(cancel).expect(200);
  validateSuccess('post', root + '/invitations/{id}/cancel', cancel, cancelled);
  expect(cancelled.body.invitation.state).toBe('cancelled');
  const missing = await auth(call.post(root + '/invitations/nope/cancel')).send(cancel).expect(404);
  validate('post', root + '/invitations/{id}/cancel', cancel, missing);

  const third = await auth(call.post(root + '/invitations')).send(invite()).expect(200);
  const report = { by: 'office-tv', blocked: { reason: 'Finish school first' } };
  const blocked = await auth(call.post(root + '/invitations/' + third.body.invitation.id + '/report')).send(report).expect(200);
  validateSuccess('post', root + '/invitations/{id}/report', report, blocked);
  expect(blocked.body.invitation).toMatchObject({ state: 'blocked', reason: 'Finish school first' });

  // Reading is the read grant; inviting, cancelling, answering and reporting are the write grant.
  const op = path => compiled.openApi.paths[root + path];
  expect(op('/lobby').get['x-dayside-iam'].variants[''].permissionRef).toEqual({ owner: pianoOwner, action: 'piano-games.read' });
  expect(op('/invitations').post['x-dayside-iam'].variants[''].permissionRef).toEqual({ owner: pianoOwner, action: 'piano-games.write' });
}, 90000);
