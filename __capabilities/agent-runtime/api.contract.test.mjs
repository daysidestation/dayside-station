import { expect, it, vi } from 'vitest';
import { routerFixture } from '../../tests/_lib/api-contract/routerFixture.mjs';
import { createAgentMemoryRouter } from './server/api/createAgentMemoryRouter.mjs';
import { createAgentMetaRouter } from './server/api/createAgentMetaRouter.mjs';
import { satelliteBearerAuth } from './server/api/middlewares/satelliteBearerAuth.mjs';
import { mountAgentHttp } from './server/api/mountAgentHttp.mjs';
import { AgentMemoryAdministrationService } from './server/application/AgentMemoryAdministrationService.mjs';
import { AgentOrchestrator } from './server/application/AgentOrchestrator.mjs';
import { WorkingMemoryState } from './server/application/framework/WorkingMemory.mjs';

const base = '/api/v1/agents', logger = { debug() {}, info() {}, warn() {}, error() {} };
const native = ['echo', 'health-coach', 'lifeplan-guide', 'paged-media-toc'];

// The real orchestrator, routers and memory service over fake agents: nothing here can reach a model.
const mounted = async ({ satelliteHousehold = 'home' } = {}) => {
  const ran = vi.fn(), background = vi.fn(async () => ({ taskId: 'task-1' }));
  const orchestrator = new AgentOrchestrator({ logger, agentRuntime: { executeInBackground: background }, createTurnId: () => 'turn-1' });
  class Daily { static id = 'daily-summary'; static description = 'Summarize the day'; static schedule = '0 6 * * *'; }
  const fake = id => class {
    static id = id;
    static description = 'Fake ' + id;
    async run(input, { context }) {
      ran(id, input, context);
      if (input === 'fail' || input?.[0]?.content === 'fail') throw new Error('model unavailable');
      return { output: 'Hello', content: 'Hello', toolCalls: [] };
    }
    async *runStream(input, { context }) {
      ran(id, input, context);
      yield { type: 'text-delta', text: 'Hel' };
      yield { type: 'tool-start', toolName: 'look' };
      if (input === 'fail') throw new Error('model unavailable');
      yield { type: 'finish', reason: 'stop' };
    }
    getTools() { return []; }
    getSystemPrompt() { return ''; }
    getAssignments() { return id === 'health-coach' ? [new Daily()] : []; }
    async runAssignment(assignmentId, options) {
      ran(id, assignmentId, options);
      if (assignmentId !== 'daily-summary') throw new Error('Unknown assignment: ' + assignmentId);
      return { summary: 'Done' };
    }
  };
  for (const id of [...native, 'concierge']) orchestrator.register(fake(id), {});
  const memories = new Map();
  const workingMemory = { load: vi.fn(async (agentId, userId) => memories.get(agentId + userId) ?? new WorkingMemoryState()), save: vi.fn(async (agentId, userId, value) => { memories.set(agentId + userId, value); }) };
  const satellites = new Map([['fixture', { id: 'kitchen' }]]);
  const fixture = await routerFixture({ owner: '__capabilities/agent-runtime', count: 24, owned: row => ['http.agents', 'http.ai'].includes(row.surfaceId),
    mount: app => {
      for (const agentId of native) mountAgentHttp(app, { orchestrator, agentId, mountPath: base, wireFormat: 'native', logger });
      app.use(base, createAgentMemoryRouter({ logger, memoryAdministration: new AgentMemoryAdministrationService({ orchestrator, workingMemory, createEmptyState: () => new WorkingMemoryState() }) }));
      app.use(base, createAgentMetaRouter({ orchestrator, logger }));
      mountAgentHttp(app, { orchestrator, agentId: 'concierge', mountPath: '/v1', wireFormat: 'openai-chat-completions', advertisedModels: ['example-house'], logger,
        contextExtractor: req => ({ satellite: req.satellite, conversationId: req.body?.conversation_id ?? null }),
        authMiddleware: [satelliteBearerAuth({ logger, satelliteRegistry: { householdId: satelliteHousehold, findByToken: async value => satellites.get(value) ?? null } })] });
      app.use((_error, _req, res, _next) => res.sendStatus(500));
    } });
  return { ...fixture, ran, background, memories, workingMemory, satellites };
};
const events = response => response.text.split('\n\n').filter(Boolean).map(line => line.replace(/^data: /, ''));

it.each(native)('runs %s only on the caller\'s own data and only with that run\'s grant', async id => {
  const { as, grant, valid, compiled, state, ran, background } = await mounted();
  const userId = id === 'paged-media-toc' ? 'admin' : 'member';
  const requester = as(userId), mine = { input: 'hi', context: { userId }, threadId: 'evening' };
  const [run, stream, later] = ['run', 'run-stream', 'run-background'].map(kind => `${base}/${id}/${kind}`);
  for (const path of [run, stream, later]) {
    await as(null).post(path).send(mine).expect(401);
    await requester.post(path).send(mine).expect(403);
  }
  // The indexer also reads and writes a shared book cache. Even an explicit
  // grant for a member on their own agent memory cannot authorize that.
  if (id === 'paged-media-toc') {
    for (const kind of ['run', 'run-stream', 'run-background']) {
      const path = `${base}/${id}/${kind}`, action = `agents.${id}.${kind}.write`;
      expect(compiled.permissions.find(row => row.id === action)).toMatchObject({
        defaultRoles: [], authority: 'admin', sensitive: true, scope: 'person', resourceType: 'person',
        effects: ['read', 'write', 'execute'],
      });
      await as('owner').post(path).send({ input: 'hi', context: { userId: 'owner' } }).expect(403);
      grant(action, 'member');
      await as('member').post(path).send({ input: 'hi', context: { userId: 'member' } }).expect(403);
    }
  }
  // One kind of run does not allow another.
  grant(`agents.${id}.run.write`, userId);
  for (const path of [stream, later]) await requester.post(path).send(mine).expect(403);
  grant(`agents.${id}.run-stream.write`, userId);
  grant(`agents.${id}.run-background.write`, userId);
  for (const path of [run, stream, later]) {
    await requester.post(path).send({ ...mine, context: { userId: 'other' } }).expect(403);
    await requester.post(path).send({ input: 'hi' }).expect(403);
    await requester.post(path).send({ ...mine, context: { userId, role: 'admin' } }).expect(403);
  }
  expect(ran).not.toHaveBeenCalled();
  expect(background).not.toHaveBeenCalled();

  expect(valid('post', run, await requester.post(run).send(mine).expect(200)).output).toBe('Hello');
  expect(ran.mock.calls[0][2]).toMatchObject({ userId, threadId: JSON.stringify(['home', id, userId, 'evening']) });
  valid('post', run, await requester.post(run).send({ context: mine.context }).expect(400));
  await requester.post(run).send({ ...mine, input: 'fail' }).expect(500);

  const streamed = await requester.post(stream).send(mine).expect(200);
  expect(ran.mock.calls.at(-1)[2]).toMatchObject({ userId, threadId: JSON.stringify(['home', id, userId, 'evening']) });
  expect(streamed.headers['content-type']).toMatch(/^text\/event-stream/);
  expect(compiled.openApi.paths[stream].post.responses[200].content).toHaveProperty(['text/event-stream']);
  expect(events(streamed).map(line => JSON.parse(line).type)).toEqual(['text-delta', 'tool-start', 'finish', 'done']);
  const broken = await requester.post(stream).send({ ...mine, input: 'fail' }).expect(200);
  expect(JSON.parse(events(broken).at(-1))).toEqual({
    type: 'error', code: 'AGENT_RUN_FAILED', message: 'The agent run failed',
  });
  valid('post', stream, await requester.post(stream).send({ context: mine.context }).expect(400));

  valid('post', later, await requester.post(later).send(mine).expect(202));
  expect(background).toHaveBeenCalledTimes(1);
  expect(background.mock.calls[0][0].context).toMatchObject({ userId, threadId: JSON.stringify(['home', id, userId, 'evening']) });
  valid('post', later, await requester.post(later).send({ context: mine.context }).expect(400));
  state.current = false;
  ran.mockClear();
  for (const path of [run, stream, later]) await requester.post(path).send(mine).expect(403);
  expect(ran).not.toHaveBeenCalled();
  expect(background).toHaveBeenCalledTimes(1);
});

it('lists agents and assignments only for an administrator holding each grant', async () => {
  const { as, grant, valid, state } = await mounted();
  const admin = as('admin'), assignments = base + '/health-coach/assignments', route = base + '/{agentId}/assignments';
  for (const [path, action] of [[base, 'agents.list.read'], [assignments, 'agents.assignments.read']]) {
    await as(null).get(path).expect(401);
    await admin.get(path).expect(403);
    grant(action, 'member');
    await as('member').get(path).expect(403);
  }
  grant('agents.list.read', 'admin');
  await admin.get(assignments).expect(403);
  expect(valid('get', base, await admin.get(base).expect(200)).agents).toHaveLength(native.length + 1);
  await admin.head(base).expect(200);
  grant('agents.assignments.read', 'admin');
  expect(valid('get', route, await admin.get(assignments).expect(200)).assignments).toHaveLength(1);
  await admin.head(assignments).expect(200);
  valid('get', route, await admin.get(base + '/missing/assignments').expect(404));
  state.current = false;
  await admin.get(base).expect(403);
  await admin.get(assignments).expect(403);
});

it('runs an assignment only for an administrator on their own data', async () => {
  const { as, grant, valid, state, ran } = await mounted();
  const admin = as('admin'), path = base + '/health-coach/assignments/daily-summary/run', route = base + '/{agentId}/assignments/{assignmentId}/run';
  await as(null).post(path).send({ userId: 'admin' }).expect(401);
  grant('agents.assignments.read', 'admin');
  await admin.post(path).send({ userId: 'admin' }).expect(403);
  grant('agents.assignment.write', 'member');
  await as('member').post(path).send({ userId: 'member' }).expect(403);
  grant('agents.assignment.write', 'admin');
  await admin.post(path).send({ userId: 'member' }).expect(403);
  await admin.post(path).send({}).expect(403);
  await admin.post(base + '/echo/assignments/daily-summary/run').send({ userId: 'admin' }).expect(403);
  expect(ran).not.toHaveBeenCalled();
  valid('post', route, await admin.post(path).send({ userId: 'admin' }).expect(200));
  valid('post', route, await admin.post(base + '/health-coach/assignments/missing/run').send({ userId: 'admin' }).expect(404));
  state.current = false;
  ran.mockClear();
  await admin.post(path).send({ userId: 'admin' }).expect(403);
  expect(ran).not.toHaveBeenCalled();
});

it('reads and erases an agent\'s memory only for an administrator and only their own', async () => {
  const { as, grant, valid, state, memories, workingMemory } = await mounted();
  const admin = as('admin'), path = base + '/health-coach/memory/admin', route = base + '/{agentId}/memory/{userId}';
  const kept = new WorkingMemoryState();
  kept.set('last_check', 'ok');
  kept.set('streak', 3);
  memories.set('health-coachadmin', kept);
  for (const method of ['get', 'delete']) await as(null)[method](path).expect(401);
  await admin.get(path).expect(403);
  grant('agents.memory.read', 'member');
  grant('agents.memory.write', 'member');
  for (const method of ['get', 'delete']) await as('member')[method](base + '/health-coach/memory/member').expect(403);
  grant('agents.memory.read', 'admin');
  for (const target of [path, path + '/streak']) await admin.delete(target).expect(403);
  await admin.get(base + '/health-coach/memory/member').expect(403);
  expect(workingMemory.load).not.toHaveBeenCalled();
  expect(workingMemory.save).not.toHaveBeenCalled();
  expect(Object.keys(valid('get', route, await admin.get(path).expect(200)).entries)).toEqual(['last_check', 'streak']);
  await admin.head(path).expect(200);
  valid('get', route, await admin.get(base + '/missing/memory/admin').expect(404));
  grant('agents.memory.write', 'admin');
  await admin.delete(base + '/health-coach/memory/member').expect(403);
  expect(valid('delete', route + '/{key}', await admin.delete(path + '/streak').expect(200)).deleted).toBe(true);
  valid('delete', route + '/{key}', await admin.delete(base + '/missing/memory/admin/streak').expect(404));
  valid('delete', route, await admin.delete(path).expect(200));
  valid('delete', route, await admin.delete(base + '/missing/memory/admin').expect(404));
  expect(memories.get('health-coachadmin').toJSON()).toEqual({});
  state.current = false;
  workingMemory.save.mockClear();
  await admin.get(path).expect(403);
  await admin.delete(path).expect(403);
  expect(workingMemory.save).not.toHaveBeenCalled();
});

// No saved grant applies here: the satellite's own registration is the authority.
it('answers the chat API only for a satellite registered to this household', async () => {
  const { as, grant, valid, compiled, ran, satellites } = await mounted();
  const chat = '/v1/chat/completions', models = '/v1/models', ask = { model: 'example-house', messages: [{ role: 'user', content: 'hi' }], conversation_id: 'c1' };
  const satellite = request => request.set('Authorization', 'Bearer fixture');
  valid('get', models, await as(null).get(models).expect(401));
  valid('post', chat, await as(null).post(chat).send(ask).expect(401));
  await as(null).post(chat).set('Authorization', 'Bearer unknown').send(ask).expect(401);
  // An account, even with a saved grant, is not a satellite.
  grant('ai.compatibility.write', 'owner');
  await as('owner').post(chat).send(ask).expect(401);
  expect(ran).not.toHaveBeenCalled();
  expect(valid('get', models, await satellite(as(null).get(models)).expect(200)).data).toHaveLength(1);
  await satellite(as(null).head(models)).expect(200);
  expect(valid('post', chat, await satellite(as(null).post(chat)).send(ask).expect(200)).choices[0].message.content).toBe('Hello');
  // The run is attributed to the satellite, never to a household adult.
  expect(ran.mock.calls[0][2]).toMatchObject({ userId: 'satellite:kitchen', conversationId: JSON.stringify(['kitchen', 'c1']) });
  valid('post', chat, await satellite(as(null).post(chat)).send({ messages: [] }).expect(400));
  valid('post', chat, await satellite(as(null).post(chat)).send({ messages: [{ role: 'user', content: 'fail' }] }).expect(502));
  const streamed = await satellite(as(null).post(chat)).send({ ...ask, stream: true }).expect(200);
  expect(streamed.headers['content-type']).toMatch(/^text\/event-stream/);
  expect(compiled.openApi.paths[chat].post.responses[200].content).toHaveProperty(['text/event-stream']);
  const lines = events(streamed);
  expect(lines.at(-1)).toBe('[DONE]');
  expect(lines.slice(0, -1).map(line => JSON.parse(line).choices[0].delta)).toEqual([{ role: 'assistant' }, { content: 'Hel' }, {}]);
  satellites.clear();
  ran.mockClear();
  await satellite(as(null).post(chat)).send(ask).expect(401);
  expect(ran).not.toHaveBeenCalled();
});

it('refuses a satellite registered to another household', async () => {
  const { as, ran } = await mounted({ satelliteHousehold: 'elsewhere' });
  await as(null).get('/v1/models').set('Authorization', 'Bearer fixture').expect(403);
  await as(null).post('/v1/chat/completions').set('Authorization', 'Bearer fixture').send({ messages: [{ role: 'user', content: 'hi' }] }).expect(403);
  expect(ran).not.toHaveBeenCalled();
});
