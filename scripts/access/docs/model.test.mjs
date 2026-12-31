// @vitest-environment node
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import yaml from 'js-yaml';
import { expect, test } from 'vitest';
import { declarationsAt } from '../contract-tree.mjs';
import { reconcile } from '../reconcile-inventory.mjs';
import { expandBaseline, normalize, registeredRows, regressions, verifyBaseline, verifyMounted } from './model.mjs';

const owner = '__capabilities/device-dispatch';
const read = path => readFileSync(path, 'utf8');
const nfc = () => yaml.load(read(owner + '/api.contract.yml'));
const { publication, stability, documentation, sandbox, ...map } =
  nfc().operations.find(op => op.operationId === 'nfc.household' && op.variant === 'map');
const unclassifiedMap = { ...map, owner, id: 'nfc.household~map' };
const readDebt = { owner, id: 'nfc.household~read', dimension: 'publication' };
const mapDebt = { ...readDebt, id: unclassifiedMap.id };
const reviewed = {
  publication: { visibility: 'published' }, stability: 'experimental',
  sandbox: { support: 'simulated', adapter: 'nfc' },
  documentation: { resource: 'tags', group: 'devices', title: 'Assign a tag', summary: 'Associate a tag with content.',
    guide: 'assign-tag', related: ['nfc.household~read'] },
};
const fixture = metadata => ({ ...nfc(), operations: [{ ...map, ...metadata }] });

test("prevents debt transfer between selectors", async () => {
  expect(regressions([unclassifiedMap], [readDebt]).map(d => d.id)).toContain('nfc.household~map')
})

test('requires a measured fix, retires the old exception and rejects candidate additions', () => {
  const fixed = normalize([fixture(reviewed)]);
  const broken = normalize([fixture({ ...reviewed, publication: undefined })]);
  expect(regressions(broken, [])).toEqual([mapDebt]);
  expect(regressions(broken, [{ ...mapDebt, owner: 'frontend' }])).toEqual([mapDebt]);
  expect(() => verifyBaseline(broken, [], [mapDebt])).toThrow(/added/);
  expect(() => verifyBaseline([], [mapDebt], [])).toThrow(/evidence/);
  expect(() => verifyBaseline(broken, [mapDebt], [])).toThrow(/evidence/);
  expect(() => verifyBaseline(fixed, [mapDebt], [mapDebt])).toThrow(/stale/);
  expect(() => verifyBaseline(fixed, [mapDebt], [])).not.toThrow();
  expect(() => verifyBaseline(broken, [], [])).toThrow(/regression/);
});

test('rejects incomplete decisions, duplicate IDs and undocumented exclusions', () => {
  for (const bad of [
    { publication: { visibility: 'internal' } }, { publication: { visibility: 'withheld', reason: ' ' } },
    { publication: { visibility: 'public' } }, { stability: 'unresolved' },
    { sandbox: { support: 'native' } }, { sandbox: { support: 'unavailable' } },
    { documentation: { title: 'Assign a tag' } },
  ]) expect(() => normalize([fixture(bad)])).toThrow();
  const manifest = fixture(reviewed);
  manifest.operations.push(map);
  expect(() => normalize([manifest])).toThrow(/duplicate/i);
});

test('preserves aliases, installation, HEAD and wire access without opting public routes in', () => {
  const manifest = { version: 1, owner, permissions: [], operations: [], operationGroups: [{
    defaults: { surfaceId: 'web', channel: 'http', action: null, variant: '', access: 'public',
      installed: 'when-configured', reason: 'Landing page', http: { responses: { 200: { description: 'Landing' } },
        optionalPath: { operationId: 'landing.short', description: 'Default page', responses: { 200: { description: 'Default' } } } } },
    methods: ['HEAD'], paths: [{ path: '/landing/:page', id: 'landing' }],
  }] };
  const [row] = normalize([manifest]);
  expect(row).toMatchObject({ ...manifest.operationGroups[0].defaults, owner, id: 'landing.head', operation: 'HEAD /landing/:page' });
  expect(row.publication).toBeUndefined();
  expect(regressions([row], []).map(d => d.dimension).sort()).toEqual(['documentation', 'publication', 'sandbox', 'stability']);
});

test('matches every declared reconciliation identity and the checked-in debt', () => {
  const paths = execFileSync('git', ['ls-files', '-z', '*api.contract.yml', '__contracts/api.manifest.yml'], { encoding: 'utf8' }).split('\0');
  const rows = registeredRows(paths, read);
  const baseline = expandBaseline(JSON.parse(read('scripts/access/docs/baseline.json')));
  // Snapshot consistency only. Release verification also compares the candidate
  // with a separately selected trusted revision via verifyBaseline.
  expect(regressions(rows, [])).toEqual(baseline);
  expect(rows.some(row => row.http?.optionalPath?.operationId === 'printer.ping.default.get')).toBe(true);
  const report = reconcile({ manifests: declarationsAt(paths, read) });
  expect(() => verifyMounted(rows, report, 'missing')).toThrow(/incomplete/i);
  const identity = ({ id, surfaceId, selector }) => ({ id, surfaceId, selector });
  expect(rows.map(identity).sort(byId)).toEqual(report.rows.map(identity).sort(byId));
  function byId(a, b) { return a.id.localeCompare(b.id); }
}, 60000);

test('retains IAM references and isolates shared YAML blocks between siblings', () => {
  const rows = normalize([nfc()]);
  const write = rows.find(row => row.id === 'nfc.household~map');
  expect(write).toMatchObject({ action: map.action, additionalActions: map.additionalActions, selector: map.selector });
  write.http.summary = 'Private';
  expect(rows.find(row => row.id === 'nfc.household~read').http.summary).toEqual(map.http.summary);
});

test('rejects selector or surface drift even under a matching mounted ID', () => {
  const revision = 'a'.repeat(40);
  const rows = normalize([fixture(reviewed)]);
  const report = { revision, complete: true, differences: [], rows: [{ ...rows[0], assemblies: { configured: { installation: 'mounted' } } }] };
  expect(() => verifyMounted(rows, report, revision)).not.toThrow();
  for (const change of [{ selector: { ...map.selector, value: 'read' } }, { surfaceId: 'wrong' }, { id: 'wrong' }]) {
    expect(() => verifyMounted(rows, { ...report, rows: [{ ...report.rows[0], ...change }] }, revision)).toThrow();
  }
});

test('rejects two identities that trade places while the count stays the same', () => {
  const revision = 'a'.repeat(40);
  const rows = normalize([nfc()]).filter(row => ['nfc.household~read', 'nfc.household~map'].includes(row.id));
  expect(rows).toHaveLength(2);
  const mounted = row => ({ ...row, assemblies: { configured: { installation: 'mounted' } } });
  const [first, second] = rows.map(mounted);
  const report = { revision, complete: true, differences: [], rows: [first, second] };
  expect(() => verifyMounted(rows, report, revision)).not.toThrow();
  const swapped = [{ ...first, id: second.id }, { ...second, id: first.id }];
  expect(() => verifyMounted(rows, { ...report, rows: swapped }, revision)).toThrow(/Mounted identity mismatch/);
});
