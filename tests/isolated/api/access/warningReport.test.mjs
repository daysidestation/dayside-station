import { describe, expect, it, vi } from 'vitest';
import { LogStoreAccessWarningSource } from '#adapters/auth/LogStoreAccessWarningSource.mjs';
import { NOT_COVERED, buildReport, periodMs, reportLines } from '#apps/auth/warningReport.mjs';
import { createRefusalsReader, logStoreBase } from '#composition/access/accessWarningReport.mjs';

const at = time => Date.parse('2030-01-01T' + time + 'Z');
const screen = { route: 'GET /api/v1/things', permission: 'things.read', reason: 'not_open_to_this_screen', callerKind: 'screen', callerId: 'screen-a',
  caller: 'screen', device: 'screen-a', operationId: 'things.list', app: 'tv', screenArea: 'things' };
const nobody = { route: 'GET /api/v1/things', permission: 'things.read', reason: 'sign_in_required', callerKind: 'anonymous', caller: 'device',
  device: 'fleet:unpaired', operationId: 'things.list' };
const summary = (time, values) => ({ at: at(time), checked: '10', wouldRefuse: '1', unchecked: '0', failed: '0', kinds: '2', listIsFull: 'false', ...values });

describe('the report of what enforcement would refuse', () => {
  const statuses = {
    alreadyRefused: '0', alreadyRefused401: '0', alreadyRefused403: '0', alreadyRefused409: '0',
    alreadyRefusedOther4xx: '0', alreadyRefused5xx: '0',
  };
  const first = summary('10:00:00', { ...statuses, alreadyRefused: '3', alreadyRefused401: '1', alreadyRefused409: '2' });
  const second = summary('10:10:00', { ...statuses, alreadyRefused: 7, alreadyRefused403: 2, alreadyRefused409: 1,
    alreadyRefusedOther4xx: 3, alreadyRefused5xx: 1 });

  it('sums only route replies across windows and distinguishes zero from missing data', () => {
    const { notJudged } = buildReport({ rows: [screen], summaries: [second, first] });
    expect(notJudged.alreadyRefused).toBe(10);
    expect(notJudged.alreadyRefusedByStatus).toEqual({ http401: 1, http403: 2, http409: 3, other4xx: 3, http5xx: 1 });
    expect(buildReport({ summaries: [summary('10:00:00', statuses)] }).notJudged.alreadyRefusedByStatus)
      .toEqual({ http401: 0, http403: 0, http409: 0, other4xx: 0, http5xx: 0 });
    expect(buildReport({}).notJudged.alreadyRefusedByStatus).toBeNull();
  });

  it('prints known zeros and keeps the total when response codes were not recorded', () => {
    const print = summaries => reportLines(buildReport({ summaries }), { since: '1h' }).join('\n');
    const known = print([second]);
    for (const [code, value] of [['401', 0], ['403', 2], ['409', 1], ['other 4xx', 3], ['5xx', 1]]) {
      expect(known).toMatch(new RegExp(code + '[^\\n]*?\\b' + value + '\\b', 'i'));
    }
    const old = print([summary('10:00:00', { alreadyRefused: 7 })]);
    expect(old).toMatch(/already refused.*\b7\b/i);
    expect(old).toMatch(/(?:response|status) codes?.*unavailable/i);
    expect(print([])).toContain('not counted in this period');
    for (const incomplete of [old, print([])]) expect(incomplete).not.toMatch(/401|403|409|4xx|5xx/);
  });

  it('withholds the global breakdown for filtered or incomplete reports', () => {
    const summaries = [first, second];
    for (const filter of [{ callerKind: 'person', callerId: 'member-a' }, { matchesCaller: () => true },
      { operationId: 'things.list' }, { permission: 'things.read' }]) {
      expect(buildReport({ summaries, filter }).notJudged.alreadyRefusedByStatus).toBeNull();
    }
    expect(buildReport({ summaries, truncated: true }).notJudged.alreadyRefusedByStatus).toBeNull();
    const later = { ...second, at: at('11:30:00') };
    expect(buildReport({ summaries: [first, later] }).notJudged.alreadyRefusedByStatus).toBeNull();
  });

  it('requires a complete, safe and coherent breakdown in every summary', () => {
    const old = summary('10:10:00', { alreadyRefused: '0' });
    const partial = { ...second };
    delete partial.alreadyRefused401;
    const maximum = Number.MAX_SAFE_INTEGER;
    const large = { ...first, alreadyRefused: maximum, alreadyRefused401: maximum, alreadyRefused409: 0 };
    const invalid = [old, partial, { ...second, alreadyRefused: undefined }, { ...second, alreadyRefused: '8' },
      summary('10:10:00', { ...statuses, alreadyRefused: maximum + 1, alreadyRefused403: maximum + 1 }),
      { ...second, alreadyRefused: '0x7' },
      ...[null, '', ' ', false, [], -1, '1.5', '0x0', 'NaN', Infinity].map(value => ({ ...second, alreadyRefused401: value }))];
    for (const row of invalid) {
      expect(buildReport({ summaries: [first, row] }).notJudged.alreadyRefusedByStatus).toBeNull();
    }
    // Opposing errors cancel in the aggregate, but neither window is coherent.
    const inconsistent = [{ ...first, alreadyRefused: 4 }, { ...second, alreadyRefused: 6 }];
    expect(buildReport({ summaries: inconsistent }).notJudged.alreadyRefusedByStatus).toBeNull();
    expect(buildReport({ summaries: [large, second] }).notJudged.alreadyRefusedByStatus).toBeNull();
  });

  it('keeps the full not-judged totals across old summaries, named deltas, live failures and invalid detail', () => {
    const route = { id: 'thing.list~one', method: 'GET', path: '/things/:id', count: 2 };
    const failed = { id: null, method: 'POST', path: '/thing', count: 1 };
    const { notJudged } = buildReport({ filter: { callerKind: 'screen' }, summaries: [
      summary('10:00:00', { alreadyRefused: '3', failed: '2' }),
      summary('10:10:00', { alreadyRefused: '2', alreadyRefusedRoutes: JSON.stringify([route]),
        failed: '2', failedRoutes: JSON.stringify([failed]) }),
      summary('10:20:00', { alreadyRefused: '3', alreadyRefusedRoutes: JSON.stringify([route, { ...route, path: '/?token=secret' }]),
        failed: '1', failedRoutes: 'broken' }),
    ] });
    expect(notJudged).toMatchObject({
      alreadyRefused: 8, alreadyRefusedRoutes: [{ ...route, count: 4 }], alreadyRefusedUnlisted: 4,
      failed: 5, failedRoutes: [failed], failedUnlisted: 4,
    });
    expect(JSON.stringify(notJudged)).not.toContain('secret');
    expect(buildReport({ summaries: [summary('10:10:00', {})] }).notJudged)
      .toMatchObject({ alreadyRefusedRoutes: [], alreadyRefusedUnlisted: null });
  });

  it('keeps at most 100 APIs by count and never attributes more requests than the summary counted', () => {
    const one = { id: null, method: 'GET', path: '/api', count: 2 };
    const summaries = Array.from({ length: 102 }, (_, index) => summary('10:00:00', {
      failed: '1', failedRoutes: JSON.stringify([one]),
      alreadyRefused: String(index + 1), alreadyRefusedRoutes: JSON.stringify([{ ...one, path: '/api/' + index, count: index + 1 }]),
    }));
    const { notJudged } = buildReport({ summaries });
    expect(notJudged.alreadyRefusedRoutes).toHaveLength(100);
    expect(notJudged.alreadyRefusedRoutes[0]).toEqual({ ...one, path: '/api/101', count: 102 });
    expect(notJudged).toMatchObject({ alreadyRefusedUnlisted: 3, failedRoutes: [], failedUnlisted: 102 });
  });

  it('sums the first of a kind and its repeats, and says for whom and where', () => {
    const report = buildReport({ rows: [
      { at: at('10:00:00'), ...screen, count: '1', policyRevision: '1' },
      { at: at('10:10:00'), ...screen, count: '4', total: '5', policyRevision: '2', app: 'menu' },
      // After a restart the kind is logged as new again.
      { at: at('12:00:00'), ...screen, count: '1', policyRevision: '2' },
      { at: at('09:00:00'), ...nobody, count: '1' },
      { at: at('09:10:00'), ...nobody, count: '2', total: '3', device: 'fleet:other' },
    ], summaries: [] });
    expect(report).toMatchObject({ total: 2, refusals: 9 });
    expect(report.kinds).toEqual([
      { count: 6, callerKind: 'screen', callerId: 'screen-a', roles: null, route: 'GET /api/v1/things', operationId: 'things.list', permission: 'things.read',
        reason: 'not_open_to_this_screen', screenArea: 'things', needs: null, apps: ['tv', 'menu'], claimedDevices: [], policyRevision: 2,
        classification: 'real_refusal', nextStep: expect.stringMatching(/screen.*area/i),
        firstSeen: '2030-01-01T10:00:00.000Z', lastSeen: '2030-01-01T12:00:00.000Z' },
      expect.objectContaining({ count: 3, callerKind: 'anonymous', callerId: null, claimedDevices: ['fleet:unpaired', 'fleet:other'], policyRevision: null }),
    ]);
    expect(report.callers).toEqual([{ callerKind: 'screen', callerId: 'screen-a', count: 6, kinds: 1 }, { callerKind: 'anonymous', callerId: null, count: 3, kinds: 1 }]);
    expect(report.routes).toEqual([{ route: 'GET /api/v1/things', operationId: 'things.list', permission: 'things.read', count: 9, kinds: 2 }]);
  });

  it('counts every filtered kind and its repeats before cutting the list short', () => {
    const rows = [
      { ...nobody, count: 3 }, { ...nobody, count: 7 },
      { ...nobody, reason: 'no_rule_for_route' },
      { ...nobody, route: 'WS subscribe sample', reason: 'no_permission_for_topic', count: 2 },
      { ...screen, count: 5 },
      { ...screen, operationId: 'platform.build.get', route: 'GET /build.txt', permission: null, count: 4 },
    ].map(row => ({ at: at('10:00:00'), ...row }));
    const report = buildReport({ rows, limit: 1 });
    expect(report.kinds).toEqual([expect.objectContaining({ classification: 'identity_missing', count: 10 })]);
    expect(report.classTotals).toEqual([
      { classification: 'identity_missing', kinds: 1, count: 10 },
      { classification: 'wrong_declaration', kinds: 2, count: 3 },
      { classification: 'real_refusal', kinds: 1, count: 5 },
      { classification: 'noise', kinds: 1, count: 4 },
    ]);
    expect(buildReport({ rows, filter: { callerKind: 'screen' } }).classTotals).toEqual([
      { classification: 'identity_missing', kinds: 0, count: 0 },
      { classification: 'wrong_declaration', kinds: 0, count: 0 },
      ...report.classTotals.slice(2),
    ]);
  });

  it.each([
    ['anonymous', 'sign_in_required', 'GET /private', 'identity_missing', /sign in/i],
    ['program', 'needs_enrolled_device_or_service', 'GET /inbox', 'identity_missing', /credential/i],
    ['anonymous', 'sign_in_or_enrolled_device_required', 'WS connect', 'identity_missing', /who asked.*reconnect/i],
    ['program', 'sign_in_or_enrolled_device_required', 'GET /private', 'identity_missing', /who asked.*sign-in session/i],
    ['anonymous', 'no_rule_for_route', 'GET /private', 'wrong_declaration', /contract/i],
    ['person', 'assignment_role_unavailable', 'GET /api/v1/admin/access/targets', 'real_refusal', /role.*installed/i],
    ['person', 'host_required', 'POST /api/v1/gaming/sessions', 'real_refusal', /gaming\.write.*game host/i],
    ['person', 'meeting_device_grant_required', 'GET /api/v1/device/:deviceId/meetings/zoom', 'real_refusal', /grant.*device/i],
    ['program', 'no_permission_for_topic', 'WS send new', 'wrong_declaration', /topic/i],
    ['screen', 'not_open_to_this_screen', 'GET /build.txt', 'noise', /public/i],
    ['screen', 'rules_unavailable', 'GET /build.txt', 'real_refusal', /rules/i],
    ['service', 'not_on_the_service_list', 'GET /api/v1/weather', 'real_refusal', /service/i],
    ['screen', 'not_open_to_this_screen', 'GET /private', 'real_refusal', /shared screen/i],
    ['anonymous', 'sign_in_required', 'WS subscribe *', 'real_refusal', /exact topic/i],
    ['person', 'sign_in_required', 'GET /private', 'real_refusal', /review who asked/i],
    ['anonymous', 'unrecognized', 'GET /private', 'real_refusal', /review who asked/i],
  ])('suggests a safe next step for %s, %s on %s', (callerKind, reason, route, classification, hint) => {
    const row = { at: at('10:00:00'), callerKind, reason, route, device: 'untrusted-name', app: 'untrusted-app' };
    const [item] = buildReport({ rows: [row] }).kinds;
    expect(item).toMatchObject({ classification, nextStep: expect.stringMatching(hint) });
    expect(item.nextStep).not.toContain('untrusted');
    expect(item.nextStep).not.toMatch(/\bcaller\b/i);
  });

  it('explains a pending device review only when the warning recorded it, even beside older summaries', () => {
    const route = 'POST /api/v1/device/:deviceId/nfc/taps';
    const event = { callerKind: 'program', route, operationId: 'nfc.taps' };
    const report = buildReport({
      rows: [
        { ...event, at: at('10:00:00'), reason: 'no_rule_for_route', count: '2' },
        { ...event, at: at('10:10:00'), reason: 'device_review_pending', count: '3' },
        { ...event, at: at('10:10:00'), route: 'GET /private', operationId: null, reason: 'no_rule_for_route' },
      ],
      summaries: [summary('10:00:00', { wouldRefuse: '2' }), summary('10:10:00', { wouldRefuse: '4' })],
    });
    expect(report).toMatchObject({ refusals: 6, total: 3, notJudged: { summaries: 2, checked: 20 } });
    const explanation = 'The screen contract is waiting for its review.';
    const printed = reportLines(report, { since: '1h' }).join('\n');
    for (const item of report.kinds) {
      expect(item.classification).toBe('wrong_declaration');
      expect(printed).toContain(item.reason);
      expect(printed).toContain(item.nextStep);
      if (item.reason === 'device_review_pending') {
        expect(item).toMatchObject({ route, count: 3 });
        expect(printed).toContain(explanation);
        expect(item.nextStep).toMatch(/check|verify|follow/i);
        expect(item.nextStep).not.toMatch(/declare|write a rule/i);
      } else {
        expect(item.reason).toBe('no_rule_for_route');
        expect(item.nextStep).toMatch(/check.*active.*declar/i);
        expect(item.nextStep).not.toContain(explanation);
      }
    }
    expect(printed.split(explanation)).toHaveLength(2);
  });

  it('distinguishes the old phone declaration from the same call after its correction', () => {
    const row = { at: at('10:00:00'), callerKind: 'program', route: 'POST /api/v1/device/:deviceId/keeps',
      reason: 'sign_in_or_enrolled_device_required', operationId: 'device.deviceId.keeps.post' };
    const classification = permission => buildReport({ rows: [{ ...row, permission }] }).kinds[0].classification;
    expect(classification('device.write')).toBe('wrong_declaration');
    expect(classification('device.inbox.write')).toBe('identity_missing');
    const service = { ...row, callerKind: 'service', permission: 'device.write', reason: 'not_on_the_service_list' };
    expect(buildReport({ rows: [service] }).kinds[0].classification).toBe('real_refusal');
  });

  it('reads events from before warnings said for whom, and finds their operation by its route', () => {
    const older = [
      { at: at('10:00:00'), route: 'GET /api/v1/things', reason: 'not_permitted', caller: 'member', roles: 'member', count: '1' },
      { at: at('10:00:00'), route: 'GET /api/v1/things', reason: 'not_on_the_service_list', caller: 'service', device: 'sample-worker', count: '1' },
      { at: at('10:00:00'), route: 'WS connect', reason: 'sign_in_or_enrolled_device_required', caller: 'nobody signed in', app: 'program:script', count: '1' },
    ];
    const report = buildReport({ rows: older, operationIdOf: route => (route === 'GET /api/v1/things' ? 'things.list' : null) });
    expect(report.kinds.map(row => [row.callerKind, row.callerId, row.operationId]).sort()).toEqual(
      [['person', null, 'things.list'], ['program', null, null], ['service', 'sample-worker', 'things.list']]);
    expect(buildReport({ rows: older, operationIdOf: () => 'things.list', filter: { callerKind: 'service', callerId: 'sample-worker' } }).total).toBe(1);
    expect(buildReport({ rows: older, filter: { operationId: 'things.list' } }).total).toBe(0);
  });

  it('says what was not judged, so a quiet log is not read as nothing to fix', () => {
    const { notJudged } = buildReport({ rows: [], truncated: true,
      summaries: [
        summary('10:20:00', { unchecked: '3', alreadyRefused: '5', live: 'off', policyRevision: '2', failed: '1' }),
        summary('10:00:00', { unchecked: '2' }),
        summary('10:10:00', { unchecked: '1', alreadyRefused: '4', live: 'on', policyRevision: '1', listIsFull: 'true' }),
        summary('11:30:00', {}),
      ],
      unchecked: [{ at: at('10:10:00'), route: 'POST /api/v1/things/pair', operationId: 'things.pair', count: '2' },
        { at: at('10:20:00'), route: 'POST /api/v1/things/pair', operationId: 'things.pair', count: '3' }, { at: at('10:20:00'), count: '1' }] });
    expect(notJudged).toEqual({
      checked: 40, unchecked: 6, failed: 1, alreadyRefused: 9, alreadyRefusedByStatus: null, live: null, policyRevision: null, listWasFull: true,
      alreadyRefusedRoutes: [], alreadyRefusedUnlisted: 9, failedRoutes: [], failedUnlisted: 1,
      uncheckedRoutes: [{ route: 'POST /api/v1/things/pair', operationId: 'things.pair', reason: null, count: 5 },
        { route: null, operationId: null, reason: null, count: 1 }],
      summaries: 4, firstSummary: '2030-01-01T10:00:00.000Z', lastSummary: '2030-01-01T11:30:00.000Z',
      gaps: [{ from: '2030-01-01T10:20:00.000Z', to: '2030-01-01T11:30:00.000Z' }], notCovered: [...NOT_COVERED], complete: false,
    });
    // The live switch and the revision are the latest summary's.
    expect(buildReport({ summaries: [summary('10:10:00', { live: 'on', policyRevision: '1' }), summary('10:20:00', { live: 'off', policyRevision: '2' })] }).notJudged)
      .toMatchObject({ live: 'off', policyRevision: 2, gaps: [], complete: true });
    // Summaries from before requests already refused were counted cannot say how many there were.
    expect(buildReport({ summaries: [summary('10:00:00', {})] }).notJudged.alreadyRefused).toBeNull();
    expect(buildReport({}).notJudged).toMatchObject({ summaries: 0, checked: 0, firstSummary: null, lastSummary: null });
  });

  it('separates missed starts, bus checks, unknown reasons and old lines without inventing a reason', () => {
    const route = 'POST /api/v1/things/pair';
    const report = buildReport({ summaries: [summary('10:00:00', { checked: 20, unchecked: 17 })], unchecked: [
      { route, count: 5, reason: 'route_check' }, { route, count: 1 },
      { reason: 'missed_start', route: 'WS send private-value', operationId: 'private-value', count: 2 }, { reason: 'missed_start', count: '1', total: '3' },
      { reason: 'connection_check', count: 4 }, { reason: 'unknown', count: 1 }, { reason: 'private-value', count: 1 },
    ] });
    expect(report.notJudged.unchecked).toBe(17);
    expect(report.notJudged.uncheckedRoutes.map(({ route, reason, count }) => [route, reason, count])).toEqual([
      [route, 'route_check', 5], [null, 'connection_check', 4], [null, 'missed_start', 3],
      [null, 'unknown', 2], [route, null, 1],
    ]);
    const printed = reportLines(report, { since: '1h' }).join(' ');
    expect(printed).toContain('20 requests and live messages observed');
    expect(printed).toContain('missed the start');
    expect(printed).toContain('reason not recorded');
    expect(printed).not.toContain('private-value');
  });

  it('prints every kind under its caller, then the routes, then what was not judged', () => {
    const report = buildReport({ rows: [{ at: at('10:00:00'), ...screen, count: '2' }, { at: at('09:00:00'), ...nobody, count: '1' }],
      summaries: [summary('10:10:00', { unchecked: '4', alreadyRefused: '7', live: 'off' })],
      unchecked: [{ at: at('10:10:00'), route: 'POST /api/v1/things/pair', count: '4' }] });
    const printed = reportLines(report, { since: '3d' }).join('\n');
    expect(printed).toContain('over 3d: 3 requests of 2 kinds');
    expect(printed).toMatch(/screen screen-a: 2 requests, 1 kind\n\s+2 {2}GET \/api\/v1\/things\n\s+not_open_to_this_screen · things\.read · things\.list · area things/);
    expect(printed).toMatch(/anonymous: 1 request,[\s\S]*claims fleet:unpaired/);
    expect(printed).toContain(report.kinds[0].nextStep);
    expect(printed).toMatch(/By route\n\s+3 {2}GET \/api\/v1\/things {2}\(2 kinds\)/);
    expect(printed).toMatch(/Not judged[\s\S]*unchecked \(no separate Warn decision\): 4[\s\S]*already refused today \(a route answered 400 or above\): 7/);
    expect(printed).toMatch(/live switch: off \(live connections are open and outside the rules\)/);
    expect(printed).toMatch(/Unchecked routes and live messages\n\s+4 {2}POST \/api\/v1\/things\/pair/);
    expect(printed).toMatch(/Never looked at\n\s+Scheduled jobs/);
    expect(printed).toMatch(/handler.*game host/i);
    expect(reportLines(buildReport({}), { since: '1d' }).join('\n')).toMatch(/none[\s\S]*logged no summary in this period[\s\S]*not counted in this period/);
  });

  it('takes a period in minutes, hours or days, up to the week the log is kept', () => {
    expect([periodMs('90m'), periodMs('24h'), periodMs('3d'), periodMs('7d')]).toEqual([5_400_000, 86_400_000, 259_200_000, 604_800_000]);
    for (const text of ['8d', '0h', '3', 'd', '3 d', '-1d', '1w', '', null, undefined, '3d; rm']) expect([text, periodMs(text)]).toEqual([text, null]);
  });
});

describe('the warning events in the log store', () => {
  const lines = rows => ({ ok: true, text: async () => rows.map(row => JSON.stringify(row)).join('\n') });
  const own = { 'context.source': 'backend' };

  it('asks a day at a time for the four events and keeps their data', async () => {
    const fetchImpl = vi.fn(async (_url, { body }) => (body.get('query').includes('[2030-01-01T00:00:00.000Z') ? lines([
      { _msg: 'iam.warning.would_refuse', _time: '2030-01-01T10:00:00Z', 'data.route': 'GET /api/v1/things', 'data.count': '1', 'context.host': 'elsewhere', level: 'warn', ...own },
      { _msg: 'iam.warning.summary', _time: '2030-01-01T10:10:00Z', 'data.checked': '10', ...own },
      { _msg: 'iam.warning.unchecked', _time: '2030-01-01T10:10:00Z', 'data.route': 'POST /api/v1/things/pair', 'data.count': '2', ...own },
      // A page or a device may log an event of any name. Only the server's own are read.
      { _msg: 'iam.warning.would_refuse', _time: '2030-01-01T10:05:00Z', 'data.callerId': 'Canary Display Name', 'data.count': '99999', 'context.source': 'frontend' },
      { _msg: 'iam.warning.summary', _time: '2030-01-01T10:06:00Z', 'data.checked': '99999' },
      { _msg: 'something.else', _time: '2030-01-01T10:10:00Z', 'data.note': 'quotes iam.warning.summary' },
    ]) : lines([{ _msg: 'iam.warning.repeated', _time: '2030-01-02T10:00:00Z', 'data.route': 'GET /api/v1/things', 'data.count': '3', ...own }])));
    const source = new LogStoreAccessWarningSource({ baseUrl: 'http://log-store.test:9428', fetchImpl });
    const found = await source.read({ since: Date.parse('2030-01-01T00:00:00Z'), until: Date.parse('2030-01-02T12:00:00Z') });
    expect(found).toEqual({ truncated: false,
      rows: [{ at: at('10:00:00'), route: 'GET /api/v1/things', count: '1' }, { at: Date.parse('2030-01-02T10:00:00Z'), route: 'GET /api/v1/things', count: '3' }],
      summaries: [{ at: at('10:10:00'), checked: '10' }], unchecked: [{ at: at('10:10:00'), route: 'POST /api/v1/things/pair', count: '2' }] });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [url, { method, body }] = fetchImpl.mock.calls[1];
    expect([String(url), method]).toEqual(['http://log-store.test:9428/select/logsql/query', 'POST']);
    expect(body.get('query')).toBe('_time:[2030-01-02T00:00:00.000Z,2030-01-02T12:00:00.000Z) AND context.source:"backend" AND '
      + '("iam.warning.would_refuse" OR "iam.warning.repeated" OR "iam.warning.summary" OR "iam.warning.unchecked")');
  });

  it('a store that refuses, is away or answers nonsense is one typed error', async () => {
    const period = { since: 0, until: 1000 };
    for (const fetchImpl of [async () => ({ ok: false, status: 502 }), async () => { throw new Error('ECONNREFUSED'); }, async () => ({ ok: true, text: async () => 'not json' })]) {
      await expect(new LogStoreAccessWarningSource({ baseUrl: 'http://log-store.test', fetchImpl }).read(period))
        .rejects.toMatchObject({ code: 'access_warning_log_unavailable' });
    }
  });
});

describe('the refusals reader', () => {
  it('asks the store once for the views one page needs, and again when the answer is old', async () => {
    let now = Date.parse('2030-01-02T00:00:00Z');
    const source = { read: vi.fn(async () => ({ rows: [{ at: at('10:00:00'), ...screen, count: '1' }], summaries: [], unchecked: [], truncated: false })) };
    const read = createRefusalsReader({ source, clock: () => now, keepMs: 30_000 });
    expect(await read({ since: '24h' })).toMatchObject({ available: true, since: '24h', total: 1, from: '2030-01-01T00:00:00.000Z' });
    expect(await read({ since: '24h', callerKind: 'person', callerId: 'member-a' })).toMatchObject({ available: true, total: 0 });
    expect(source.read).toHaveBeenCalledTimes(1);
    // Asked at once, as a page does, they still share one question to the store.
    now += 31_000;
    await Promise.all([read({ since: '24h' }), read({ since: '24h', callerKind: 'screen' }), read({ since: '24h', permission: 'things.read' })]);
    expect(source.read).toHaveBeenCalledTimes(2);
    expect(source.read).toHaveBeenCalledWith({ since: now - 86_400_000, until: now });
    await read({ since: '3d' });
    now += 31_000;
    await read({ since: '24h' });
    expect(source.read).toHaveBeenCalledTimes(4);
  });

  it('never throws: an unreachable store, no store and a bad question each have an answer', async () => {
    const logger = { warn: vi.fn() };
    const down = createRefusalsReader({ source: { read: async () => { throw Object.assign(new Error('unavailable'), { cause: new Error('ECONNREFUSED') }); } }, logger });
    expect(await down({ since: '1d' })).toEqual({ available: false, reason: 'log_store_unreachable', since: '1d', total: 0, refusals: 0, kinds: [], callers: [], routes: [], notJudged: null });
    expect(logger.warn).toHaveBeenCalledWith('access.refusals.unavailable', { error: 'ECONNREFUSED' });
    expect(await createRefusalsReader({})()).toMatchObject({ available: false, reason: 'log_store_not_configured', since: '24h' });
    // An address that is not one must not stop the server that is being put together.
    expect(await createRefusalsReader({ baseUrl: 'log-store.test:9428' })()).toMatchObject({ available: false, reason: 'log_store_not_configured' });
    // After a failure the store is asked again, not remembered as down.
    let up = false;
    const flaky = createRefusalsReader({ source: { read: async () => { if (!up) throw new Error('down'); return { rows: [], summaries: [], unchecked: [] }; } } });
    expect((await flaky()).available).toBe(false);
    up = true;
    expect((await flaky()).available).toBe(true);
    expect(await down({ since: 'always' })).toEqual({ invalid: 'invalid_period' });
    expect(await down({ callerKind: 'role' })).toEqual({ invalid: 'invalid_caller_kind' });
  });

  it('finds the log store named outright, or the one the server ships its log to', () => {
    const configService = { get: name => (name === 'logging.remoteSink' ? { enabled: true, url: 'http://log-store.test:9428/insert/jsonline?_stream_fields=level' } : null) };
    expect(logStoreBase({ env: { DAYSIDE_LOGSTORE: 'http://named.test:9428' }, configService })).toBe('http://named.test:9428');
    expect(logStoreBase({ env: {}, configService })).toBe('http://log-store.test:9428');
    expect(logStoreBase({ env: {}, configService: { get: () => ({ enabled: false, url: 'http://log-store.test:9428' }) } })).toBeNull();
    expect(logStoreBase({ env: {}, configService: { get() { throw new Error('unreadable'); } } })).toBeNull();
    expect(logStoreBase({ env: {} })).toBeNull();
  });
});
