import { describe, expect, it } from 'vitest';
import { requestTag, reviewVerdict, verdictReader } from './verdicts.mjs';
import { requests } from './requests.mjs';
import { readBaseline } from '../contract-baseline.mjs';
import { compare, exitCode, unusedKnown } from './compare.mjs';

const legacy = (id, verdict, status = 200, reason = null) => ({ id, status, verdict, reason });
const enforcing = (id, status) => ({ id, status });
const one = (verdict, status, { legacyStatus = 200, known = [] } = {}) => compare({
  legacy: [legacy('sample', verdict, legacyStatus)], enforcing: [enforcing('sample', status)], known });

describe('separate measurement of terminal refusals', () => {
  const reviewed = new Map(readBaseline().permissions.map(p => [p.id, p.operations]));
  const probes = requests.filter(r => r.permissionProbe && !r.id.startsWith('sessions.'));
  it.each(probes)('pins $id to the reviewed permission and HTTP template', row => {
    const operation = row.method + ' /api/v1' + (row.routeTemplate ?? row.path);
    const matching = reviewed.get(row.permissionProbe)?.filter(e => e.channel === 'http' && e.operation === operation);
    expect(matching).toHaveLength(1);
    const observed = { app: requestTag(row), effect: 'refuse', permission: row.permissionProbe, route: operation };
    expect(reviewVerdict(row, 403, observed)).toBe(observed);
  });
  const trial = { id: 'sample', method: 'GET', path: '/sample', permissionProbe: 'sample.read' };
  it('needs a matching, independently observed permission, regardless of the enforcing answer', () => {
    const observed = { app: requestTag(trial), effect: 'allow', permission: trial.permissionProbe, route: 'GET /api/v1/sample' };
    expect(requestTag(trial)).not.toBe(requestTag({ id: trial.id }));
    expect(reviewVerdict(trial, 403, observed)).toBe(observed);
    expect(one('allow', 403, { legacyStatus: 403 }).differences[0].kind).toBe('judge_lenient');
    expect(one('refuse', 200, { legacyStatus: 401 }).differences[0].kind).toBe('judge_strict');
    expect(reviewVerdict(trial, 401, undefined).effect).toBe('unchecked');
    for (const change of [{ app: 'other' }, { permission: 'another.read' }, { route: null },
      { route: 'GET /api/v1/other' }, { route: 'POST /api/v1/sample' }]) {
      expect(reviewVerdict(trial, 401, { ...observed, ...change }).effect).toBe('unchecked');
    }
    expect(reviewVerdict(trial, 404, observed).effect).toBe('unchecked');
    expect(reviewVerdict({ id: trial.id }, 401, observed).effect).toBe('unchecked');
  });
  it('measures anonymous challenges separately from parent authority and invalid requests', () => {
    const challenges = requests.filter(r => r.permissionProbe && r.as === 'anonymous');
    expect(challenges).toHaveLength(10);
    expect(new Set(challenges.map(r => r.permissionProbe)).size).toBe(10);
    const device = challenges.find(r => r.method === 'PUT');
    const answer = { app: requestTag(device), effect: 'refuse', permission: device.permissionProbe, route: 'PUT /api/v1/device-trust/devices/:deviceId/lost' };
    expect(reviewVerdict(device, 401, answer)).toBe(answer);
    expect(reviewVerdict(device, 401, { ...answer, route: 'PUT /api/v1' + device.path }).effect).toBe('unchecked');
    expect(requests.find(r => r.as === 'admin' && r.path === '/supervision/diagnostics').permissionProbe).toBeUndefined();
    expect(requests.find(r => r.as === 'member' && r.path === '/admin/access/targets').permissionProbe).toBeUndefined();
  });
  it.each(['owner', 'admin'])('exercises the missing and named target roles as %s', as => {
    const rows = requests.filter(r => r.as === as && r.path.startsWith('/admin/access/targets'));
    expect(rows.map(r => r.path)).toEqual(['/admin/access/targets', ...['member', 'admin', 'owner'].map(roleId =>
      '/admin/access/targets?roleId=' + roleId)]);
    expect(rows[0].permissionProbe).toBe('admin.enter');
    expect(new Set(rows.map(r => r.id)).size).toBe(4);
  });
  it.each(['owner', 'admin'])('exercises self and household session permissions separately as %s', as => {
    const rows = requests.filter(r => r.as === as && r.id.startsWith('sessions.'));
    expect(rows.map(r => [r.method, r.path, r.permissionProbe])).toEqual([
      ['HEAD', '/auth/sessions', 'access.sessions.self'],
      ['GET', '/auth/sessions?scope=household', 'access.sessions.manage'],
    ]);
    expect(new Set(rows.map(r => r.id)).size).toBe(2);
  });
  it.each(['GET', 'HEAD', 'POST'])('checks the permission for a denied meeting %s with a valid request', method => {
    const row = requests.find(r => r.method === method && r.path === '/device/screen-media/meetings/zoom');
    expect(row).toMatchObject({ as: 'owner', routeTemplate: '/device/:deviceId/meetings/zoom',
      permissionProbe: method === 'POST' ? 'device.meetings.join' : 'device.meetings.read' });
    if (method === 'POST') expect(row.body).toMatchObject({ url: expect.any(String), dispatchId: expect.any(String) });
    expect(reviewVerdict(row, 403, { app: requestTag(row), effect: 'refuse', permission: row.permissionProbe,
      route: method + ' /api/v1/device/:deviceId/meetings/zoom' }).effect).toBe('refuse');
  });
});

describe('compare', () => {
  it('agrees when the judge refuses and enforcement answers 401 or 403', () => {
    expect(one('refuse', 403)).toEqual({ agree: 1, differences: [] });
    expect(one('refuse', 401)).toEqual({ agree: 1, differences: [] });
  });

  it('agrees when the judge allows and enforcement answers below 400', () => {
    expect(one('allow', 200)).toEqual({ agree: 1, differences: [] });
    expect(one('allow', 304)).toEqual({ agree: 1, differences: [] });
  });

  it('calls an allowed request that enforcement refuses judge_lenient', () => {
    const { agree, differences } = one('allow', 403);
    expect(agree).toBe(0);
    expect(differences).toEqual([{ id: 'sample', kind: 'judge_lenient', legacyStatus: 200, verdict: 'allow', reason: null,
      enforcingStatus: 403, known: false }]);
  });

  it('calls a refused request that enforcement allows judge_strict', () => {
    expect(one('refuse', 200).differences[0].kind).toBe('judge_strict');
  });

  it('calls a request the judge did not speak for unchecked, whatever enforcement answered', () => {
    for (const status of [200, 204, 401, 403, 404, 409]) expect(one('unchecked', status).differences[0].kind).toBe('unchecked');
  });

  it('calls any 5xx other, from either run and whatever the judge said', () => {
    for (const verdict of ['allow', 'refuse', 'unchecked']) expect(one(verdict, 503).differences[0].kind).toBe('other');
    expect(one('unchecked', 200, { legacyStatus: 500 }).differences[0].kind).toBe('other');
  });

  it('calls a 404 or 409 from enforcement other when the judge gave a verdict', () => {
    expect(one('allow', 404).differences[0].kind).toBe('other');
    expect(one('refuse', 409).differences[0].kind).toBe('other');
    expect(one('allow', 400).differences[0].kind).toBe('other');
  });

  it('keeps the reason the judge gave', () => {
    const { differences } = compare({ legacy: [legacy('sample', 'refuse', 200, 'not_permitted')], enforcing: [enforcing('sample', 200)], known: [] });
    expect(differences[0].reason).toBe('not_permitted');
  });

  it('marks a listed difference as known, and exits 0 only when all are', () => {
    const runs = { legacy: [legacy('first', 'allow'), legacy('second', 'refuse'), legacy('third', 'allow')],
      enforcing: [enforcing('first', 403), enforcing('second', 200), enforcing('third', 200)] };
    const listed = { id: 'first', kind: 'judge_lenient', reason: 'sample', ticket: 'sample1' };
    const some = compare({ ...runs, known: [listed] });
    expect(some.agree).toBe(1);
    expect(some.differences.map(row => [row.id, row.known])).toEqual([['first', true], ['second', false]]);
    expect(exitCode(some)).toBe(1);
    const all = compare({ ...runs, known: [listed, { id: 'second', kind: 'judge_strict', reason: 'sample' }] });
    expect(exitCode(all)).toBe(0);
    expect(exitCode({ agree: 3, differences: [] })).toBe(0);
  });

  it('does not accept a listing for another kind of difference', () => {
    const result = one('allow', 403, { known: [{ id: 'sample', kind: 'unchecked', reason: 'sample' }] });
    expect(result.differences[0].known).toBe(false);
  });

  it('does not accept a listing once enforcement answers something else than the entry names', () => {
    const known = [{ id: 'sample', kind: 'unchecked', reason: 'Refused today as well.', enforcing: 403 }];
    expect(one('unchecked', 403, { legacyStatus: 403, known }).differences[0].known).toBe(true);
    const opened = one('unchecked', 200, { legacyStatus: 403, known });
    expect(opened.differences[0]).toMatchObject({ kind: 'unchecked', known: false });
    expect(exitCode(opened)).toBe(1);
    expect(() => one('unchecked', 403, { known: [{ ...known[0], enforcing: 'refused' }] })).toThrow(/status/);
  });

  it('refuses a known list with no reason, a repeated id, or a lenient judge without a ticket', () => {
    const bad = known => () => one('allow', 403, { known });
    expect(bad([{ id: 'sample', kind: 'judge_lenient', ticket: 'sample1' }])).toThrow(/reason/);
    expect(bad([{ id: 'sample', kind: 'judge_lenient', reason: 'sample' }])).toThrow(/ticket/);
    expect(bad([{ id: 'sample', kind: 'other', reason: 'a' }, { id: 'sample', kind: 'other', reason: 'b' }])).toThrow(/twice/);
  });

  it('fails when a request is missing from one run', () => {
    expect(() => compare({ legacy: [legacy('first', 'allow')], enforcing: [], known: [] })).toThrow(/first.*enforcing/);
    expect(() => compare({ legacy: [], enforcing: [enforcing('second', 200)], known: [] })).toThrow(/second.*legacy/);
  });

  it('fails when a request was sent twice in one run', () => {
    expect(() => compare({ legacy: [legacy('first', 'allow'), legacy('first', 'allow')], enforcing: [enforcing('first', 200)], known: [] }))
      .toThrow(/twice/);
  });

  it('lists known entries that no longer differ', () => {
    const result = one('allow', 200, { known: [{ id: 'sample', kind: 'other', reason: 'sample' }, { id: 'gone', kind: 'other', reason: 'sample' }] });
    expect(unusedKnown(result, [{ id: 'sample' }, { id: 'gone' }])).toEqual(['sample', 'gone']);
  });
});

it('reads a concurrent append only once its newline arrives and rejects malformed records', () => {
  let text = '{"effect":"allow"}\n{"effect":"ref';
  const read = verdictReader(() => text);
  expect(read()).toEqual([{ effect: 'allow' }]);
  text += 'use"}';
  expect(read()).toEqual([]);
  text += '\n';
  expect(read()).toEqual([{ effect: 'refuse' }]);
  expect(read()).toEqual([]);
  text += '{broken}\n';
  expect(read).toThrow(SyntaxError);
});
