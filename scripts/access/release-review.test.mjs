import { expect, it } from 'vitest';
import { verifyInstallation } from './e2e/startup.mjs';
import { releaseReview } from './release-review.mjs';

function fixture() {
  const revision = 'a'.repeat(40);
  const capturedAt = '2026-12-01T00:00:00Z';
  const channels = ['http', 'spa', 'ws', 'cli', 'job', 'http', 'http', 'http', 'http'];
  const ids = ['iam.policy.inspect', 'iam.access.section', 'socket.subscribe.instruct.media',
    'cli.concierge.satellites', 'job.ambient-tv', 'nfc.admin~map', 'nfc.taps', 'supervision.bootstrap.get', 'platform.test.refused'];
  const assemblies = Object.fromEntries(['disabled', 'starter', 'reviewed', 'configured', 'single']
    .map(name => [name, { revision, capturedAt, status: 'surveyed' }]));
  const owner = 'example';
  const rows = ids.map((id, i) => {
    const [operationId, variant] = id.split('~');
    return { owner, id, operationId, variant, assemblies: ['starter'], http: { responses: i === 0 ? { 503: {} } : { 200: {} } },
      ...(i === 6 && { additionalActionConditions: { lookup: 'tag_lookup' } }),
      ...(i === 4 && { registeredDispatch: { conditionalPolicy: true } }),
      channel: channels[i], operation: 'sample', group: 'personal',
      access: i < 7 ? 'protected' : i === 7 ? 'public' : 'refused', action: i < 7 ? 'read' : null,
      scope: i >= 7 ? 'none' : i === 5 ? 'system' : i === 6 ? 'person' : 'household' };
  });
  const operations = rows.map(row => {
    const evidence = [];
    function add(key, actual = true) {
      evidence.push({ testId: row.id + '/' + key, expected: actual, actual, status: 'passing' });
    }
    add('reference');
    for (const name of Object.keys(assemblies)) {
      const mounted = row.assemblies.includes(name);
      add('installation/' + name, mounted ? 'mounted' : 'absent');
      Object.assign(evidence.at(-1), { binding: mounted, admin: name === 'single' ? 'not-applicable' : row.access,
        published: mounted ? [row.id] : [] });
    }
    if (row.access === 'protected') {
      add('requirements');
      add('selection/read');
      add('mounted/positive', [200]);
      add('mounted/denied', [403]);
      add('mounted/invalid-context', [401]);
      if (['cli', 'job', 'ws'].includes(row.channel) || row.http.responses[503]) add('mounted/unavailable', [503]);
      if (row.channel === 'job') add('mounted/conditional', [403, 200]);
      if (row.id === 'nfc.taps') add('mounted/conditional', [403, 200]);
    } else {
      add('selection');
      add('mounted/' + row.access);
    }
    return { ...row, evidence };
  });
  const sources = Object.fromEntries(['coverage', 'reconciliation', 'links', 'matrix', 'parity', 'http']
    .map(name => [name, { revision, status: 'passing' }]));
  const observations = [];
  for (const channel of ['http', '']) {
    for (const scope of ['person', 'household', 'system', 'none']) {
      if (channel && scope === 'none') continue;
      const ids = rows.filter(row => (!channel || channel === row.channel) && row.scope === scope).map(row => row.id);
      observations.push({ channel, scope, domain: '', ids });
    }
  }
  observations.push({ ...observations[0], domain: 'personal' });
  return { revision, dirty: false, manifests: [{ owner, operations: rows }],
    index: { revision, complete: true, issues: [], sources, owners: { example: { operations } } },
    links: { revision, complete: true, issues: [], rows },
    reconciliation: { revision, complete: true, differences: [], assemblies, rows: rows.map(row => ({
      ...row, assemblies: Object.fromEntries(Object.keys(assemblies).map(name => [name, {
        installation: name === 'starter' ? 'mounted' : 'absent', bound: name === 'starter',
        admin: name === 'single' ? 'not-applicable' : row.access, published: name === 'starter' ? [row.id] : [],
      }])),
    })) },
    walk: { revision, capturedAt, build: 'b'.repeat(64), assembly: 'serve.mjs', dirty: false, partial: false,
      adminNavigation: true, restrictedDenied: true, invalid: 0, total: rows.length, catalog: rows, observations,
      reads: { admin: 200, resident: 403, anonymous: 401 }, policyRevision: 1, afterRevision: 1,
      surveyReads: { admin: 200, resident: 403, anonymous: 401 }, discrepancyCount: 0, discrepancies: [], rendered: [],
      survey: { routes: 0, undeclared: 0, withoutRule: 0 } } };
}

it('keeps human approval and deployment open after synthetic checks pass', () => {
  const result = releaseReview(fixture());
  expect(result.issues).toEqual([]);
  expect(result.decision).toBe('blocked');
  expect(result.owners.example.decision).toBe('pending');
  expect(result.traces['nfc.admin~map'].id).toBe('nfc.admin~map');
});

it('flags stale, incomplete and restricted evidence and equal-size filter substitutions', () => {
  const data = fixture();
  data.index.sources.parity.revision = 'old';
  data.walk.survey.undeclared = 374;
  data.walk.undeclaredRoutes = [{ method: 'GET', path: '/sample' }];
  data.walk.reads.resident = 200;
  data.walk.observations[0].ids = ['wrong'];
  data.walk.catalog = [...data.walk.catalog, data.walk.catalog[0]];
  data.reconciliation.assemblies.single.status = 'unknown';
  expect(releaseReview(data).issues.map(i => i.testId)).toEqual(expect.arrayContaining([
    'parity/source', 'walk/survey', 'walk/undeclared/complete', 'walk/reads', 'filter/http/all/person', 'admin/duplicate', 'single/survey',
  ]));
});

it('retains missing residuals by variant and blocks mismatched observed outcomes', () => {
  const data = fixture();
  const rows = data.index.owners.example.operations;
  rows[5].evidence.pop();
  rows[6].evidence.at(-1).actual = [200];
  const result = releaseReview(data);
  expect(result.owners.example.open).toBe(2);
  expect(result.traces['nfc.admin~map'].gaps).toEqual(['nfc.admin~map/mounted/invalid-context']);
  expect(result.traces['nfc.taps'].gaps).toEqual(['nfc.taps/mounted/conditional']);
  expect(releaseReview({ manifests: data.manifests, revision: data.revision }).counts.open).toBe(9);
});

it('opens deleted conditional and unavailable tests on their exact operations', () => {
  const data = fixture();
  for (const row of data.index.owners.example.operations) {
    row.evidence = row.evidence.filter(test => !/mounted\/(conditional|unavailable)$/.test(test.testId));
  }
  const result = releaseReview(data);
  for (const id of ['nfc.taps', 'job.ambient-tv']) {
    expect(result.traces[id].gaps).toContain(id + '/mounted/conditional');
    expect(result.traces[id].disposition).toBe('open');
  }
  for (const id of ['iam.policy.inspect', 'job.ambient-tv', 'cli.concierge.satellites', 'socket.subscribe.instruct.media']) {
    expect(result.traces[id].gaps).toContain(id + '/mounted/unavailable');
  }
});

it.each([['bound', 'binding'], ['admin', 'admin'], ['published', 'published']])(
  'rejects jointly omitted %s in installation evidence', (field, key) => {
    const data = fixture();
    delete data.reconciliation.rows[0].assemblies.single[field];
    const test = data.index.owners.example.operations[0].evidence.find(t => t.testId.endsWith('/single'));
    delete test[key];
    expect(releaseReview(data).traces['iam.policy.inspect'].disposition).toBe('open');
  });

it('compares installation outcomes even when asserted expectations were also replaced', () => {
  const data = fixture();
  const test = data.index.owners.example.operations[0].evidence.find(t => t.testId.endsWith('/starter'));
  test.expected = test.actual = 'absent';
  expect(releaseReview(data).traces['iam.policy.inspect'].disposition).toBe('open');
});

it('keeps complete unbound prefixes open and rejects substitutions and duplicate identities', () => {
  const data = fixture();
  const rows = Array.from({ length: 374 }, (_, i) => ({ operation: 'GET /sample/' + i, id: null, channel: 'http',
    surfaceId: 'unattributed-http', owner: 'fixture', variant: '', causes: ['undeclared', 'unboundTerminal'] }));
  data.walk.survey.undeclared = rows.length;
  Object.assign(data.walk, { discrepancyCount: rows.length, discrepancies: rows,
    rendered: rows.map(row => JSON.stringify([row.surfaceId, row.channel, row.operation, row.variant])) });
  const result = releaseReview(data);
  expect(result.synthetic.surveyDetails.undeclared).toMatchObject({ reported: 374, unknown: 0, disposition: 'open' });
  expect(result.issues.map(i => i.testId)).toEqual(['walk/survey', 'walk/selector-open']);
  rows[373] = { ...rows[0], owner: null };
  expect(releaseReview(data).issues.map(i => i.testId)).toEqual(expect.arrayContaining([
    'walk/selector-unique', 'walk/selector-navigation', 'walk/selector-owners', 'walk/undeclared/complete',
  ]));
});

it('requires explicit survey evidence even for an empty walk', () => {
  const data = fixture();
  delete data.walk.discrepancyCount;
  delete data.walk.discrepancies;
  expect(releaseReview(data).issues.map(row => row.testId)).toContain('walk/selector-total');
  Object.assign(data.walk, { discrepancyCount: 0, discrepancies: { length: 0 } });
  expect(releaseReview(data).issues.map(row => row.testId)).toContain('walk/selector-total');
  Object.assign(data.walk, { discrepancyCount: '0', discrepancies: [] });
  expect(releaseReview(data).issues.map(row => row.testId)).toContain('walk/selector-total');
});

it('retains withheld route counts without promoting a survey position to a path', () => {
  const { walk, ...rest } = fixture();
  walk.survey.undeclared = 2;
  walk.discrepancies = [1, 1, 2].map((unresolvedRoute, i) => ({ channel: 'http', operation: null,
    surfaceId: 'http.fixture', id: null, variant: String(i), owner: 'fixture', unresolvedRoute, causes: ['undeclared'] }));
  walk.discrepancyCount = 3;
  walk.rendered = walk.discrepancies.map(row => JSON.stringify([row.surfaceId, 'http', row.unresolvedRoute, row.variant]));
  const result = releaseReview({ ...rest, walk });
  expect(result.synthetic.surveyDetails.undeclared).toMatchObject({ reported: 2, prefixes: [], disposition: 'open' });
  expect(result.issues.map(i => i.testId)).toEqual(['walk/survey', 'walk/selector-open']);
});

it('rejects boot or walk drift without disclosing the private state', () => {
  const startup = { revision: 'a'.repeat(40), build: 'b'.repeat(64) };
  const state = { ...startup, passwords: { fixture: 'withheld' } };
  expect(verifyInstallation(state, startup)).toEqual(startup);
  for (const key of ['revision', 'build']) {
    const changed = { ...startup, [key]: 'c'.repeat(startup[key].length) };
    expect(() => verifyInstallation(startup, changed)).toThrow(/revision or build changed/);
    expect(() => verifyInstallation(state, changed)).toThrow(/revision or build changed/);
    const partial = { ...state };
    delete partial[key];
    expect(() => verifyInstallation(partial, startup)).toThrow(/revision or build changed/);
  }
});
