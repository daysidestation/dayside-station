import { describe, expect, it } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { policyForHttp, selectHttpContract } from './routerPolicies.mjs';
import { agentBinding } from './agentDispatch.mjs';

describe('HTTP router policies', () => {
  it.each([
    ['GET', '/api/v1/admin/config/files{/*splat}', { id: 'installation.config.read', scope: 'system', authority: null, kind: 'data' }],
    ['POST', '/api/v1/admin/access/workloads/issue', { id: 'installation.workloads.write', scope: 'system', authority: null, delegated: true }],
    ['GET', '/api/v1/admin/health-coach/members/:username/config/:document', { scope: 'person', authority: 'admin', delegated: true }],
    ['HEAD', '/api/v1/agents/:agentId/memory/:userId', { scope: 'person', delegated: true }],
    ['POST', '/api/v1/health/nutrition/cleanup/run', { id: 'nutrition.write', scope: 'person', delegated: true }],
    ['HEAD', '/api/v1/health/day', { id: 'nutrition.history', scope: 'person', delegated: true }],
    ['GET', '/api/v1/health/daily', { id: 'health.history', scope: 'person', delegated: true }],
    ['GET', '/api/v1/piano/users/:userId/studio', { scope: 'person', delegated: true }],
    ['GET', '/api/v1/home/calendar', { scope: 'person', delegated: true }],
    ['HEAD', '/api/v1/home-automation/ha/script/:scriptId', { id: 'home.control', kind: 'command' }],
    ['GET', '/api/v1/printer/feed-button/on{/:location}', { id: 'printer.write', kind: 'command' }],
    ['GET', '/api/v1/camera/:id/snap', { id: 'camera.read', scope: 'household', proof: ['session'] }],
    ['POST', '/api/v1/camera/:id/event', { proof: ['service'], delegated: true }],
    ['POST', '/api/v1/device/station/session', { proof: ['open'], delegated: true }],
    ['POST', '/api/v1/auth/token', { proof: ['open'], delegated: true }],
    ['DELETE', '/api/v1/auth/sessions/:id', { proof: ['open'], scope: 'system', delegated: true }],
    ['GET', '/api/v1/finance/data', { id: 'finance.full.read', delegated: true }],
    ['GET', '/api/v1/cost/spend/user', { id: 'finance.full.read', delegated: true }],
    ['GET', '/api/v1/school/print/*id', { id: 'school.teacher.read', authority: 'admin' }],
    ['POST', '/api/v1/school/print/render', { id: 'school.teacher.write', authority: 'admin' }],
    ['GET', '/api/v1/school/progress/options', { id: 'school.teacher.read', authority: 'admin' }],
    ['POST', '/api/v1/school/word-ladder/fold', { id: 'school.teacher.write', authority: 'admin' }],
    ['GET', '/api/v1/school/flashcards/:deckId', { id: 'school.curriculum.read', scope: 'household' }],
    ['GET', '/api/v1/school/flashcards/:deckId/summary', { id: 'school.participant.read', scope: 'person' }],
    ['POST', '/api/v1/school/activity', { id: 'school.station-activity.write', scope: 'household', delegated: true }],
    ['GET', '/api/v1/school/transcript', { scope: 'person', delegated: true }],
    ['POST', '/api/v1/school/card-ladder/admin/regrade', { id: 'school.teacher.write', authority: 'admin', delegated: true }],
    ['GET', '/api/v1/school/language/teacher/:learnerId/history', { authority: 'admin', delegated: true }],
    ['GET', '/api/v1/fitness/sessions/:sessionId', { scope: 'person', delegated: true }],
    ['HEAD', '/api/v1/fitness/receipt/:sessionId/print{/:location}', { kind: 'command', scope: 'person', delegated: true }],
    ['GET', '/api/v1/prewarm/:token', { id: 'prewarm.redeem', kind: 'command', delegated: true }],
    ['GET', '/api/v1/fitness/provider/webhook', { id: 'fitness.provider.read', scope: 'system', delegated: true }],
    ['POST', '/api/v1/fitness/provider/webhook', { id: 'fitness.webhook', scope: 'household', proof: ['service'], delegated: true }],
    ['DELETE', '/api/v1/fitness/fingerprints', { authority: 'admin', delegated: true }],
    ['POST', '/api/v1/fitness/reflex-ball/runs', { id: 'fitness.participant.write', scope: 'person', delegated: true }],
    ['GET', '/api/v1/fitness/reflex-ball/runs/:runId', { id: 'fitness.participant.read', scope: 'person', delegated: true }],
    ['GET', '/api/v1/fitness/reflex-ball/board', { id: 'fitness.read', scope: 'household' }],
    ['GET', '/api/v1/fitness/reflex-ball/review', { id: 'fitness.reflex-ball.review.read', authority: 'admin' }],
    ['POST', '/api/v1/fitness/reflex-ball/review/:runId/verify', { id: 'fitness.reflex-ball.review.write', authority: 'admin' }],
    ['POST', '/api/v1/fitness/reflex-ball/review/:runId/void', { id: 'fitness.reflex-ball.review.write', authority: 'admin' }],
    ['POST', '/api/v1/fitness/reflex-ball/scan-window', { id: 'fitness.write', scope: 'household', delegated: true }],
    ['HEAD', '/api/v1/device/:deviceId/commands', { id: 'device.inbox.write', kind: 'command', proof: ['device'], delegated: true }],
    ['POST', '/api/v1/device/:deviceId/keeps', { id: 'device.inbox.write', kind: 'command', proof: ['device'], callerKinds: ['device'], delegated: true }],
    ['GET', '/api/v1/device/:deviceId/keeps', { id: 'device.read', kind: 'data' }],
    ['HEAD', '/api/v1/device/:deviceId/keeps', { id: 'device.read', kind: 'data' }],
    ['POST', '/api/v1/device/:deviceId/keep', { id: 'device.write', kind: 'command' }],
    ['GET', '/api/v1/device/:deviceId/volume', { kind: 'data' }],
    ['GET', '/api/v1/device/:deviceId/volume/:level', { kind: 'command', delegated: true }],
    ['GET', '/api/v1/device/:deviceId/mix', { id: 'device.control.read', kind: 'data' }],
    ['PUT', '/api/v1/device/:deviceId/mix', { id: 'device.control.write', kind: 'command', delegated: true }],
    ['PUT', '/api/v1/device/:deviceId/mix/surface', { id: 'device.control.write', kind: 'command', delegated: true }],
    ['POST', '/api/v1/device/:deviceId/mix/import', { id: 'device.control.write', kind: 'command', delegated: true }],
    ['POST', '/api/v1/device/:deviceId/nfc/admin', { authority: 'admin', delegated: true }],
    ['GET', '/api/v1/feed/data/export', { id: 'feed.export', scope: 'person', delegated: true }],
    ['GET', '/api/v1/gratitude/card/print{/:location}', { kind: 'command', scope: 'household', id: 'gratitude.print.write' }],
    ['HEAD', '/api/v1/gratitude/new', { kind: 'command', id: 'gratitude.publish.write' }],
    ['GET', '/api/v1/gratitude/bootstrap', { scope: 'household', id: 'gratitude.board.read' }],
    ['POST', '/api/v1/gratitude/selections/:category', { scope: 'person', delegated: true }],
    ['DELETE', '/api/v1/gratitude/selections/:category/:selectionId', { authority: 'admin' }],
    ['GET', '/api/v1/piano/producer/loops', { scope: 'household', id: 'piano.pool.read' }],
    ['POST', '/api/v1/piano/producer/crate', { scope: 'person', id: 'piano.author.write' }],
    ['PATCH', '/api/v1/piano/producer/crate/:id', { authority: 'admin' }],
    ['GET', '/api/v1/piano/room-recordings/:id/audio', { id: 'piano.room-recording.read', scope: 'household', kind: 'data' }],
    ['DELETE', '/api/v1/piano/room-recordings/:id', { id: 'piano.room-recording.write', authority: 'admin' }],
    ['POST', '/api/v1/piano/room-recordings/:id/pieces/:number', { id: 'piano.control' }],
    ['GET', '/api/v1/piano/activity/desk', { authority: 'admin' }],
    ['GET', '/api/v1/piano/activity/desk/:userId', { scope: 'person' }],
    ['GET', '/api/v1/emulator/library', { scope: 'person' }],
    ['GET', '/api/v1/emulator/rom/:system/:gameId', { scope: 'household' }],
    ['GET', '/api/v1/emulator/games/:system/:gameId/start', { scope: 'household', id: 'emulator.catalog.read' }],
    ['GET', '/api/v1/emulator/games/:system/:gameId/players', { scope: 'person', id: 'emulator.players.read' }],
    ['POST', '/api/v1/emulator/effects/:effectId', { callerKinds: ['device'], proof: ['device'] }],
    ['GET', '/api/v1/location/places', { scope: 'household', id: 'location.places.read' }],
    ['GET', '/api/v1/location/:user/timeline', { scope: 'person', delegated: true }],
    ['HEAD', '/api/v1/harvest/:serviceId', { id: 'installation.harvest.write', kind: 'command', scope: 'system' }],
    ['GET', '/build.txt', { proof: ['open'], scope: 'system', delegated: true }],
  ])('classifies %s %s', (method, path, expected) => {
    const policy = policyForHttp(method, path);
    expect(policy).toMatchObject(expected);
    expect(new ActionCatalog([policy]).action(policy.id)).toBeTruthy();
  });

  it('a friction break is read as admin data and ended as an admin command, never by a device', () => {
    const list = policyForHttp('GET', '/api/v1/admin/household/shutdown/cooldowns');
    const release = policyForHttp('POST', '/api/v1/admin/household/shutdown/cooldowns/:deviceId/release');
    expect(list).toMatchObject({ kind: 'data', scope: 'household', authority: 'admin' });
    expect(release).toMatchObject({ kind: 'command', scope: 'household', authority: 'admin' });
    expect(release.callerKinds).toEqual(['account']);
  });

  it('station equipment is seen and named by a signed-in administrator only', () => {
    const path = '/api/v1/admin/household/hardware-names';
    expect(policyForHttp('GET', path)).toMatchObject({ id: 'admin.hardware-names.read', kind: 'data', scope: 'household', authority: 'admin', callerKinds: ['account'] });
    expect(policyForHttp('PUT', path)).toMatchObject({ id: 'admin.hardware-names.write', kind: 'command', scope: 'household', authority: 'admin', callerKinds: ['account'] });
  });

  it('binds only the three reviewed indexer commands to the administrator’s own agent memory', () => {
    const base = '/api/v1/agents/paged-media-toc/';
    for (const name of ['run', 'run-stream', 'run-background']) {
      const path = base + name, policy = policyForHttp('POST', path);
      expect(policy).toMatchObject({ id: 'agents.paged-media-toc.' + name + '.write',
        kind: 'command', authority: 'admin', scope: 'person', delegated: true, callerKinds: ['account'] });
      expect(agentBinding(path, policy)({ body: { context: { userId: 'admin' } } })).toBe('admin');
      expect(agentBinding(path, { ...policy, authority: null })).toBe(false);
      expect(agentBinding(path, { ...policy, id: 'agents.echo.run.write' })).toBe(false);
      expect(agentBinding(path, policyForHttp('GET', path))).toBe(false);
      expect(agentBinding(path + '/extra', policy)).toBe(false);
      expect(agentBinding(path.replace('paged-media-toc', 'unknown'), policy)).toBe(false);
    }
  });

  it('a phone mix command is governed like a phone volume command', () => {
    expect(policyForHttp('PUT', '/api/v1/device/:deviceId/session/mix'))
      .toEqual(policyForHttp('PUT', '/api/v1/device/:deviceId/session/volume'));
  });

  it.each([
    ['GET', '/api/v1/new-app'],
    ['GET', '/api/v1/admin/new-private-feature'],
    ['GET', '/api/v1/home/unreviewed-operation'],
    ['GET', '/api/v1/camera/:id/snap?raw=true'],
    ['GET', '/camera/:id/snap'],
    ['GET', '/finance/data'],
    ['GET', '/cost/spend/user'],
    ['GET', '/finance/retirement'],
    ['*', '/api/v1/test/{*splat}'],
    ['TRACE', '/api/v1/health'],
  ])('leaves %s %s unclassified', (method, path) => {
    expect(policyForHttp(method, path)).toBeNull();
  });
});


it('selects only documented commands on a captured parent', () => {
  const catalog = new ActionCatalog();
  const parent = { surfaceId: 'fixture', channel: 'http', operation: 'POST /fixture' };
  catalog.installContracts({ actions: [], operations: ['map', 'remove'].map(variant => ({ ...parent, variant,
    selector: { in: 'body', name: 'op', value: variant } })), permissions: [], openApi: null, resolvers: [], legacy: [] });
  expect(selectHttpContract(catalog, parent, { body: { op: 'map' } })).toEqual({ ...parent, variant: 'map' });
  for (const body of [{}, { op: 'unknown' }, { op: ['map'] }, Object.create({ op: 'map' })]) {
    expect(selectHttpContract(catalog, parent, { body })).toBeNull();
  }
});

it('opens only the supervision routes that check their own cookie, token or password', () => {
  const proof = (method, path) => policyForHttp(method, '/api/v1/supervision/' + path).proof;
  for (const [method, path] of [['GET', 'bootstrap'], ['GET', 'access'], ['GET', 'catalog'], ['POST', 'parent-command'], ['POST', 'requests/:id/cancel']]) {
    expect(proof(method, path), path).toContain('open');
  }
  for (const [method, path] of [['GET', 'health'], ['GET', 'diagnostics'], ['POST', 'stop'], ['POST', 'release'],
    ['POST', 'requests/:id/decision'], ['POST', 'added-later'], ['GET', 'requests/:id/added-later']]) {
    expect(proof(method, path), path).not.toContain('open');
  }
});

it.each([
  ['GET', '/api/v1/economy/reviews', 'economy.reviews.read'],
  ['POST', '/api/v1/economy/reviews/:id', 'economy.reviews.write'],
])('binds %s %s to a signed-in household reviewer', (method, path, id) => {
  expect(policyForHttp(method, path)).toMatchObject({
    id, scope: 'household', callerKinds: ['account'], proof: ['session'], authority: null,
  });
});
