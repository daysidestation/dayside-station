import { expect, it } from 'vitest';
import { routerFixture } from '../../tests/_lib/api-contract/routerFixture.mjs';
import { createApprovalsRouter } from './server/api/approvals.mjs';
import { buildWorkflow, proven } from './server/application/usecases/fixtures/fakes.mjs';

const requests = '/api/v1/approvals/requests', grants = '/api/v1/approvals/grants';
const ask = { type: 'piano.extra-game-time', subjectId: 'user_3', deviceId: 'piano', item: { contentId: 'piano-game:skyline', label: 'Skyline' } };

// The real workflow over in-memory ports; `cards` records what an approver's phone would get.
const mounted = async () => {
  const workflow = buildWorkflow();
  const fixture = await routerFixture({ owner: '__capabilities/approvals', count: 5, json: false,
    owned: row => row.surfaceId === 'http.approvals',
    mount: app => app.use('/api/v1/approvals', createApprovalsRouter({ raise: workflow.raise, get: workflow.get, grants: workflow.grantsFor })) });
  return { ...fixture, workflow };
};

it('asks an approver only for a caller holding the write grant', async () => {
  const { as, grant, valid, state, workflow } = await mounted();
  const member = as('member');
  await as(null).post(requests).send(ask).expect(401);
  await member.post(requests).send(ask).expect(403);
  grant('approvals.read');
  await member.post(requests).send(ask).expect(403);
  expect(workflow.cards).toEqual([]);
  expect(workflow.store.rows.size).toBe(0);
  grant('approvals.write');
  expect(valid('post', requests, await member.post(requests).send(ask).expect(201)).status).toBe('pending');
  expect(workflow.cards).toHaveLength(1);
  valid('post', requests, await member.post(requests).send(ask).expect(409));
  valid('post', requests, await member.post(requests).send({ ...ask, extra: true }).expect(400));
  valid('post', requests, await member.post(requests).send({ ...ask, type: 'unknown.type' }).expect(404));
  await member.post(requests).send({ ...ask, type: 'tablet.escape' }).expect(403);
  await member.post(requests).send({ ...ask, subjectId: 'user_9' }).expect(403);
  // The asking device may also be named in a header, and a mismatch is refused.
  valid('post', requests, await member.post(requests).set('X-Dayside-Device', 'fleet:other').send(ask).expect(400));
  state.current = false;
  await member.post(requests).send({ ...ask, subjectId: 'user_4' }).expect(403);
  expect(workflow.cards).toHaveLength(1);
});

it('reports a request type that is connected to nothing', async () => {
  const { as, grant, valid } = await (async () => {
    const workflow = buildWorkflow({ refusal: 'claim_type_unknown' });
    return routerFixture({ owner: '__capabilities/approvals', count: 5, json: false, owned: row => row.surfaceId === 'http.approvals',
      mount: app => app.use('/api/v1/approvals', createApprovalsRouter({ raise: workflow.raise, get: workflow.get, grants: workflow.grantsFor })) });
  })();
  grant('approvals.write');
  valid('post', requests, await as('member').post(requests).send(ask).expect(503));
});

it('shows requests and live grants only to a caller holding the read grant', async () => {
  const { as, grant, valid, state, workflow } = await mounted();
  const member = as('member');
  const { requestId } = await workflow.raise.execute(ask);
  const one = requests + '/' + requestId, route = '/api/v1/approvals/requests/{requestId}';
  await as(null).get(one).expect(401);
  expect((await member.get(one).expect(403)).body).not.toHaveProperty('subjectId');
  await member.get(grants).query({ subject: 'user_3' }).expect(403);
  // Being allowed to ask does not include reading requests.
  grant('approvals.write');
  await member.get(one).expect(403);
  grant('approvals.read');
  expect(valid('get', route, await member.get(one).expect(200)).status).toBe('pending');
  await member.head(one).expect(200);
  await workflow.decide.execute({ actionId: `APPROVAL_${requestId}_APPROVE`, decision: { decision: 'approve', terms: { minutes: 15 }, message: null }, actor: proven('user_1') });
  expect(valid('get', route, await member.get(one).expect(200))).toMatchObject({ status: 'granted', terms: { minutes: 15 } });
  valid('get', route, await member.get(requests + '/apr-missing').expect(404));
  expect(valid('get', grants, await member.get(grants).query({ subject: 'user_3', entitlement: 'piano.games' }).expect(200)).grants).toHaveLength(1);
  await member.head(grants).query({ subject: 'user_3' }).expect(200);
  valid('get', grants, await member.get(grants).expect(400));
  state.current = false;
  await member.get(one).expect(403);
  await member.get(grants).query({ subject: 'user_3' }).expect(403);
});
