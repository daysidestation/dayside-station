import { expect, it, vi } from 'vitest';
import { AccessWarnings, callerOf, httpApi } from './AccessWarnings.mjs';

const refusal = { effect: 'refuse', route: 'GET /api/v1/things/:id', permission: 'things.read', reason: 'sign_in_required',
  needs: ['device', 'account'], caller: 'nobody signed in', roles: null, device: 'fleet:den', app: 'tv' };

function setup(options) {
  const logger = { warn: vi.fn(), info: vi.fn() };
  let now = 0;
  return { logger, warnings: new AccessWarnings({ logger, clock: () => ++now, ...options }) };
}

it('counts only the HTTP answers in this warning window without emitting a line for each request', () => {
  const { warnings, logger } = setup();
  const empty = { alreadyRefused401: 0, alreadyRefused403: 0, alreadyRefused409: 0, alreadyRefusedOther4xx: 0, alreadyRefused5xx: 0 };
  for (const status of [401, 403, 409, 409, 400, 404, 499, 500, 599]) warnings.skipped(refusal.route, status);
  expect(logger.info).not.toHaveBeenCalled();
  warnings.summarize();
  warnings.summarize();
  warnings.skipped(refusal.route, 403);
  warnings.summarize();
  const summaries = logger.info.mock.calls.map(([, data]) => data);
  expect(summaries).toMatchObject([
    { alreadyRefused: 9, alreadyRefused401: 1, alreadyRefused403: 1, alreadyRefused409: 2, alreadyRefusedOther4xx: 3, alreadyRefused5xx: 2 },
    { ...empty, alreadyRefused: 0 },
    { ...empty, alreadyRefused: 1, alreadyRefused403: 1 },
  ]);
  expect(JSON.parse(summaries[0].alreadyRefusedRoutes)[0].count).toBe(9);
  expect(logger.warn).not.toHaveBeenCalled();
});

it('logs the first of a kind at once and counts the rest', () => {
  const { logger, warnings } = setup();
  for (let i = 0; i < 5; i += 1) warnings.record(refusal);
  expect(logger.warn.mock.calls).toEqual([['iam.warning.would_refuse', expect.objectContaining({
    route: 'GET /api/v1/things/:id', needs: 'account or device', device: 'fleet:den', count: 1 })]]);
  warnings.summarize();
  expect(logger.warn).toHaveBeenLastCalledWith('iam.warning.repeated', expect.objectContaining({ count: 4, total: 5 }));
  logger.warn.mockClear();
  warnings.summarize();
  expect(logger.warn).not.toHaveBeenCalled();
  expect(warnings.list()).toEqual([expect.objectContaining({ count: 5, firstAt: 1 })]);
});

it('reports that it looked even when nothing would be refused', () => {
  const { logger, warnings } = setup();
  warnings.record({ effect: 'allow' });
  warnings.record({ effect: 'unchecked' });
  warnings.record({ effect: 'failed' });
  warnings.summarize();
  expect(logger.warn).not.toHaveBeenCalled();
  expect(logger.info).toHaveBeenCalledWith('iam.warning.summary',
    { checked: 3, wouldRefuse: 0, unchecked: 1, failed: 1, alreadyRefused: 0,
      alreadyRefused401: 0, alreadyRefused403: 0, alreadyRefused409: 0, alreadyRefusedOther4xx: 0, alreadyRefused5xx: 0,
      kinds: 0, listIsFull: false, live: null, policyRevision: null, catalogVersion: null });
});

it('drops labels that could carry anything else, and says when its list is full', () => {
  const { logger, warnings } = setup({ limit: 1 });
  warnings.record({ ...refusal, device: 'Bearer abc.def', app: 'x'.repeat(200), roles: ['owner', 'a b'] });
  warnings.record({ ...refusal, permission: 'other.read' });
  expect(logger.warn.mock.calls.filter(([event]) => event === 'iam.warning.would_refuse')).toHaveLength(1);
  expect(logger.warn.mock.calls[0][1]).toMatchObject({ device: null, app: null, roles: 'owner' });
  warnings.summarize();
  expect(logger.info.mock.calls[0][1]).toMatchObject({ wouldRefuse: 2, kinds: 1, listIsFull: true });
});

const fromScreen = id => ({ ...refusal, caller: 'screen', device: id, reason: 'not_open_to_this_screen' });
const fromMember = (memberId, roles = ['member']) => ({ ...refusal, caller: 'member', device: null, memberId, roles, reason: 'not_permitted' });
const logged = logger => logger.warn.mock.calls.filter(([event]) => event === 'iam.warning.would_refuse').map(([, row]) => row);

it('says for whom: the same screen twice is one kind, two screens are two', () => {
  const { logger, warnings } = setup();
  warnings.record(fromScreen('screen-a'));
  warnings.record(fromScreen('screen-a'));
  warnings.record(fromScreen('screen-b'));
  expect(logged(logger).map(row => [row.callerKind, row.callerId])).toEqual([['screen', 'screen-a'], ['screen', 'screen-b']]);
  expect(warnings.list().map(row => row.count).sort()).toEqual([1, 2]);
});

it('names a member by id, and a service by its id', () => {
  const { logger, warnings } = setup();
  warnings.record(fromMember('member-a'));
  warnings.record(fromMember('member-b'));
  warnings.record(fromMember('member-a'));
  warnings.record({ ...refusal, caller: 'service', device: 'sample-worker', reason: 'not_on_the_service_list' });
  expect(logged(logger).map(row => [row.callerKind, row.callerId])).toEqual(
    [['person', 'member-a'], ['person', 'member-b'], ['service', 'sample-worker']]);
});

it('records a caller with no id as a kind of its own, once however often it asks', () => {
  const { logger, warnings } = setup();
  // Nobody signed in, an unpaired device that only claims a name, and a program with no page.
  for (let i = 0; i < 3; i += 1) warnings.record({ ...refusal, device: null, app: 'tv' });
  for (let i = 0; i < 3; i += 1) warnings.record({ ...refusal, caller: 'device', device: 'fleet:unpaired', app: 'tv' });
  for (let i = 0; i < 3; i += 1) warnings.record({ ...refusal, device: null, app: 'program:script' });
  const rows = logged(logger);
  expect(rows.map(row => row.callerKind)).toEqual(['anonymous', 'anonymous', 'program']);
  for (const row of rows) expect(row.callerId).toBeNull();
  expect(warnings.list().map(row => row.count)).toEqual([3, 3, 3]);
  warnings.summarize();
  expect(logger.info).toHaveBeenLastCalledWith('iam.warning.summary', expect.objectContaining({ wouldRefuse: 9, kinds: 3 }));
});

it('without member ids, people are reported by their roles and still counted together', () => {
  const { logger, warnings } = setup({ withMemberId: false });
  warnings.record(fromMember('member-a'));
  warnings.record(fromMember('member-b'));
  warnings.record(fromMember('member-c', ['guest']));
  expect(logged(logger).map(row => [row.callerKind, row.callerId, row.roles])).toEqual([['person', null, 'member'], ['person', null, 'guest']]);
  expect(warnings.list().map(row => row.count)).toEqual([2, 1]);
});

it('takes a member id only: a display name, or anything else on the outcome, never reaches an event', () => {
  const { logger, warnings } = setup();
  warnings.record({ ...fromMember('Canary Display Name'), displayName: 'Canary Display Name', name: 'Canary Display Name',
    membership: { displayName: 'Canary Display Name' }, token: 'canary-token', url: '/api/v1/things/7?secret=canary-query' });
  warnings.record({ ...fromScreen('Canary Display Name') });
  warnings.summarize();
  const all = JSON.stringify([logger.warn.mock.calls, logger.info.mock.calls, warnings.list()]);
  expect(all).not.toMatch(/canary/i);
  expect(logged(logger).map(row => [row.callerKind, row.callerId])).toEqual([['person', null], ['screen', null]]);
  expect(callerOf({ caller: 'member', memberId: 'member-a', device: 'fleet:unpaired' })).toEqual({ callerKind: 'person', callerId: 'member-a' });
});

it('says which catalog it was judged by, without starting a kind again when that changes', () => {
  let version = 'warn-aaaa';
  const { logger, warnings } = setup({ catalogVersion: () => version });
  warnings.record(refusal);
  version = 'warn-bbbb';
  warnings.record(refusal);
  warnings.summarize();
  expect(logged(logger)).toHaveLength(1);
  expect(logged(logger)[0].catalogVersion).toBe('warn-aaaa');
  expect(logger.warn).toHaveBeenCalledWith('iam.warning.repeated', expect.objectContaining({ catalogVersion: 'warn-bbbb', count: 1 }));
  expect(logger.info).toHaveBeenLastCalledWith('iam.warning.summary', expect.objectContaining({ catalogVersion: 'warn-bbbb' }));
  const broken = setup({ catalogVersion: () => { throw new Error('unreadable'); } });
  broken.warnings.record(refusal);
  expect(logged(broken.logger)[0].catalogVersion).toBeNull();
});

it('carries the operation id and the policy revision, and the revision follows the policy', () => {
  let revision = 4;
  const { logger, warnings } = setup({ policyRevision: () => revision, live: () => 'on',
    operationIdOf: route => (route === refusal.route ? 'things.read.one~mobile' : 'no such id!') });
  warnings.record(refusal);
  expect(logged(logger)[0]).toMatchObject({ operationId: 'things.read.one~mobile', policyRevision: 4, permission: 'things.read', reason: 'sign_in_required' });
  revision = 5;
  warnings.record(refusal);
  warnings.record({ ...refusal, route: 'GET /api/v1/other' });
  warnings.summarize();
  expect(logger.warn).toHaveBeenCalledWith('iam.warning.repeated', expect.objectContaining({ operationId: 'things.read.one~mobile', policyRevision: 5, count: 1, total: 2 }));
  // An id that is not shaped like one is dropped, and so is a source that throws.
  expect(logged(logger)[1].operationId).toBeNull();
  expect(logger.info).toHaveBeenLastCalledWith('iam.warning.summary', expect.objectContaining({ live: 'on', policyRevision: 5 }));
  const broken = setup({ policyRevision: () => { throw new Error('unreadable'); }, operationIdOf: () => { throw new Error('unreadable'); } });
  broken.warnings.record(refusal);
  expect(logged(broken.logger)[0]).toMatchObject({ operationId: null, policyRevision: null });
});

it('keeps at most its limit of kinds, says so once, and goes on counting', () => {
  const { logger, warnings } = setup({ limit: 2 });
  for (const id of ['screen-a', 'screen-b', 'screen-c', 'screen-d', 'screen-a']) warnings.record(fromScreen(id));
  expect(logged(logger)).toHaveLength(2);
  expect(logger.warn.mock.calls.filter(([event]) => event === 'iam.warning.kinds_capped')).toEqual([['iam.warning.kinds_capped', { limit: 2 }]]);
  warnings.summarize();
  expect(logger.info).toHaveBeenLastCalledWith('iam.warning.summary', expect.objectContaining({ wouldRefuse: 5, kinds: 2, listIsFull: true }));
});

it('counts unchecked reasons independently, retaining the missed start even when the detail list fills', () => {
  const { logger, warnings } = setup({ uncheckedLimit: 2 });
  const route = 'POST /api/v1/sample/pair';
  const record = (reason, route) => warnings.record({ effect: 'unchecked', reason, route, callerId: 'private-user', device: 'private-screen' });
  record('route_check', route);
  record('private-text', route);
  record('connection_check', 'WS send homeline-call:private-topic');
  record('missed_start');
  record('missed_start');
  warnings.summarize();
  const rows = () => logger.info.mock.calls.filter(([name]) => name === 'iam.warning.unchecked').map(([, row]) => row);
  expect(rows()).toEqual([
    { route, operationId: null, reason: 'route_check', count: 1, total: 1 },
    { route, operationId: null, reason: 'unknown', count: 1, total: 1 },
    { route: null, operationId: null, reason: 'connection_check', count: 1, total: 1 },
    { route: null, operationId: null, reason: 'missed_start', count: 2, total: 2 },
  ]);
  expect(logger.info.mock.calls.at(-1)[1]).toMatchObject({ checked: 5, unchecked: 5, failed: 0, wouldRefuse: 0 });
  expect(JSON.stringify(logger.info.mock.calls)).not.toContain('private-');
  logger.info.mockClear();
  record('missed_start');
  warnings.summarize();
  expect(rows()).toEqual([{ route: null, operationId: null, reason: 'missed_start', count: 1, total: 3 }]);
  expect(logger.info.mock.calls.at(-1)[1]).toMatchObject({ checked: 1, unchecked: 1 });
});

it('says what was not judged: requests already refused, and each unchecked route by name', () => {
  const { logger, warnings } = setup({ operationIdOf: () => 'sample.pair', uncheckedLimit: 2 });
  warnings.skipped();
  warnings.skipped();
  warnings.record({ effect: 'unchecked', route: 'POST /api/v1/sample/pair' });
  warnings.record({ effect: 'unchecked', route: 'POST /api/v1/sample/pair' });
  warnings.record({ effect: 'unchecked' });
  warnings.record({ effect: 'unchecked', route: 'POST /api/v1/sample/more' });
  warnings.summarize();
  const unchecked = logger.info.mock.calls.filter(([event]) => event === 'iam.warning.unchecked').map(([, row]) => row);
  expect(unchecked).toEqual([{ route: 'POST /api/v1/sample/pair', operationId: 'sample.pair', reason: 'unknown', count: 2, total: 2 },
    { route: null, operationId: null, reason: 'unknown', count: 1, total: 1 }]);
  expect(logger.info).toHaveBeenLastCalledWith('iam.warning.summary', expect.objectContaining({ checked: 4, unchecked: 4, alreadyRefused: 2 }));
  logger.info.mockClear();
  warnings.summarize();
  expect(logger.info.mock.calls.map(([event]) => event)).toEqual(['iam.warning.summary']);
  expect(logger.info).toHaveBeenLastCalledWith('iam.warning.summary', expect.objectContaining({ alreadyRefused: 0, unchecked: 0 }));
});

it('bounds the two HTTP breakdowns independently and clears their deltas with each summary', () => {
  const { logger, warnings } = setup({ uncheckedLimit: 1, operationIdOf: route => route === refusal.route ? 'things.read~item' : null });
  warnings.skipped(refusal.route);
  warnings.skipped('GET /overflow');
  warnings.skipped(refusal.route);
  warnings.record({ effect: 'failed', route: 'WS connect' });
  warnings.record({ effect: 'failed', route: 'POST /private?token=never-record' });
  warnings.record({ effect: 'failed', route: 'POST /save' });
  warnings.summarize();
  const first = logger.info.mock.calls.at(-1)[1];
  expect(first).toMatchObject({ alreadyRefused: 3, failed: 3 });
  expect(JSON.parse(first.alreadyRefusedRoutes)).toEqual([{ id: 'things.read~item', method: 'GET', path: '/api/v1/things/:id', count: 2 }]);
  expect(JSON.parse(first.failedRoutes)).toEqual([{ id: null, method: 'POST', path: '/save', count: 1 }]);
  expect(JSON.stringify(logger.info.mock.calls)).not.toMatch(/never-record|WS connect|overflow/);
  warnings.skipped('GET /overflow');
  warnings.summarize();
  const next = logger.info.mock.calls.at(-1)[1];
  expect(next).toMatchObject({ alreadyRefused: 1, failed: 0 });
  expect(next.failedRoutes).toBeUndefined();
  expect(JSON.parse(next.alreadyRefusedRoutes)).toEqual([{ id: null, method: 'GET', path: '/overflow', count: 1 }]);
});

it('keeps full totals when row or UTF-8 byte limits cut off the quieter routes', () => {
  const { logger, warnings } = setup();
  for (let i = 0; i <= 100; i += 1) warnings.skipped('GET /items/' + i);
  warnings.skipped('GET /items/100');
  for (let i = 0; i < 64; i += 1) warnings.record({ effect: 'failed', route: 'POST /' + 'é'.repeat(200) + '/' + i });
  warnings.summarize();
  const summary = logger.info.mock.calls.at(-1)[1];
  expect(summary).toMatchObject({ alreadyRefused: 102, failed: 64 });
  const refused = JSON.parse(summary.alreadyRefusedRoutes);
  expect(refused).toHaveLength(100);
  expect(refused[0]).toMatchObject({ path: '/items/100', count: 2 });
  expect(Buffer.byteLength(summary.failedRoutes)).toBeLessThanOrEqual(16_384);
  const failed = JSON.parse(summary.failedRoutes);
  expect(failed.length).toBeGreaterThan(0);
  expect(failed.length).toBeLessThan(64);
});

it('accepts optional markers only on named parameter segments and rejects slash-prefixed queries', () => {
  for (const path of ['/test/:id?', '/test/:key_1?/items/:id?', '/test{/:id}']) {
    expect(httpApi('GET ' + path)).toMatchObject({ method: 'GET', path });
  }
  for (const path of ['/test?', '/test?/private=value', '/test/:id?/private=value', '/test/:?/private', '/test/:id?token=value']) {
    expect(httpApi('GET ' + path)).toBeNull();
  }
});
