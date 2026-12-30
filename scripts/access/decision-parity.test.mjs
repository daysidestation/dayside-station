import { beforeAll, expect, it } from 'vitest';
import { decisionParity } from './decision-parity.mjs';

let report;
let byId;
beforeAll(async () => {
  report = await decisionParity();
  byId = new Map(report.results.map(row => [row.testId, row]));
}, 30000);

it('compares each declared prerequisite and the joint Admin explanation with enforcement', () => {
  expect(report.issues).toEqual([]);
  expect(byId.size).toBe(report.results.length);
  for (const row of report.results) {
    expect(row.actual, row.testId).toBe(row.expected);
    expect(row.explanation, row.testId).toBe(row.actual);
    for (const check of row.checks) {
      if (check.enforcement) expect(check.actual, row.testId).toBe(check.explanation);
      if (check.actual === 'allow') expect(check.policyRevision).toBe(report.policyRevision);
    }
  }
});

const historical = [
  'explorer.catalog.list', 'explorer.catalog.head', 'explorer.operation.explain',
  'nfc.household~read', 'nfc.household~map', 'nfc.household~remove',
  ...['list', 'read', 'device'].flatMap(part => ['get', 'head'].map(method => 'pressure_mats.' + part + '.' + method)),
  ...['recalibrate', 'reboot', 'threshold'].map(part => 'pressure_mats.' + part + '.post'),
];
it.each(historical)('checks %s with and without independent Admin entry', id => {
  const refused = byId.get(id + '/wildcard-member');
  expect(refused.checks[0]).toMatchObject({ selection: true, actual: 'allow', roles: ['wildcard'] });
  expect(refused.joint).toMatchObject({ missing: ['admin.enter'] });
  expect(byId.get(id + '/wildcard-admin').actual).toBe('allow');
});

it('requires the conditional check only for tag lookup and preserves unknowns', () => {
  expect(byId.get('nfc.taps/member').joint).toMatchObject({ status: 'not_covered', missing: ['nfc.tags.read'] });
  expect(byId.get('nfc.taps/without-lookup').joint.status).toBe('covered');
  expect(byId.get('nfc.taps/unknown-lookup').joint.reason).toBe('condition_unverified');
  expect(byId.get('nfc.taps/without-lookup').checks[1].actual).toBe('skipped');
  for (const id of ['nfc.taps/unknown-lookup', 'nfc.admin~read/no-context', 'nfc.admin~read/no-target']) {
    expect(byId.get(id).joint.status).toBe('unknown');
  }
  expect(byId.get('nfc.admin~read/no-session').checks[0]).toMatchObject({
    enforcement: { effect: 'deny', reason: 'unauthenticated' }, explanation: 'indeterminate',
  });
});

it('distinguishes selection, grant origin and the blocking rule', () => {
  expect(byId.get('nfc.admin~map/write-self').checks).toMatchObject([
    { selection: true, actual: 'allow', roles: ['write'] }, { selection: false, actual: 'deny' },
  ]);
  expect(byId.get('nfc.admin~read/restriction').checks[0]).toMatchObject({
    selection: true, actual: 'deny', rule: 'explicit_denial', origin: ['restriction'],
  });
  expect(byId.get('iam.catalog.list/wrong-caller').checks[0].rule).toBe('invalid_caller');
  expect(byId.get('nfc.admin~read/foreign').checks[0].rule).toBe('foreign_resource');
});
