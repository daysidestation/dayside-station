import { afterEach, beforeEach, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { inventory, inventoryOwnerIndex } from './api-inventory.mjs';
import { compileContracts } from '../../__backend/src/5_composition/access/contractCatalog.mjs';
import { expandContractManifest } from '../../__backend/src/5_composition/access/contractManifest.mjs';
import { checkApiContracts } from './check-api-contracts.mjs';
import { PUBLIC_OWNER_ENTRIES } from '../../tools/scripts/owner-entry-policy.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { scaffoldApiContract } from './scaffold-api-contract.mjs';

const owner = '__capabilities/device-dispatch';
const source = `${owner}/router.mjs`;
const parent = { owner, source, surfaceId: 'probe', channel: 'http', operation: 'POST /items' };
const capture = { mounted: [
  { ...parent, variants: ['map', 'remove'] },
  { ...parent, operation: 'POST /alias' },
  { ...parent, operation: 'GET /ambiguous' },
  { ...parent, operation: 'GET /ambiguous' },
], registrations: { surfaces: [
  { ...parent, variant: 'map', action: 'probe.map' },
  { ...parent, operation: 'GET /retired', action: 'probe.retired' },
] } };
let root;
let manifest;
let stub;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'scaffold-contract-'));
  mkdirSync(join(root, owner), { recursive: true });
  writeFileSync(join(root, source), '');
  manifest = join(root, owner, 'api.contract.yml');
  stub = join(root, owner, 'api.contract.test.mjs');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const generate = (root, mode) => scaffoldApiContract({ owner, mode, inventory: inventory(capture), root });

it('defaults to a dry run and creates neither proposal file', () => {
  const dry = generate(root);
  expect(dry.writes).toEqual([]);
  expect(dry.proposals).toHaveLength(2);
  expect(existsSync(manifest)).toBe(false);
  expect(existsSync(stub)).toBe(false);
});

it('runs the backend remediation command and proposes valid IDs for every observed selector', () => {
  const backend = '__backend';
  mkdirSync(join(root, backend));
  const row = { ...parent, owner: backend, source: backend + '/router.mjs', observed: true };
  const rows = [
    { ...row, operation: 'GET /items' },
    { ...row, operation: 'HEAD /items' },
    { ...row, variant: 'map' },
    { ...row, variant: 'remove' },
  ];
  const captured = { rows, issues: [], bindings: [] };
  const input = { inventory: captured, compiled: { operations: [], permissions: [], issues: [] } };
  for (const mode of ['local', 'ci']) {
    const drift = checkApiContracts({ ...input, mode });
    expect(drift.exitCode).toBe(mode === 'local' ? 0 : 1);
    const omissions = drift.issues.filter(issue => issue.code === 'missing-declaration');
    expect(omissions).toHaveLength(rows.length);
    expect(omissions).toEqual(expect.arrayContaining(rows.map(observed =>
      expect.objectContaining({
        source: observed.source, operation: observed.operation, variant: observed.variant ?? '',
        remediation: 'npm run api:scaffold -- --owner "__backend" --dry-run',
      }),
    )));
  }
  const cli = fileURLToPath(new URL('./scaffold-api-contract.mjs', import.meta.url));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { 'api:scaffold': 'node ' + JSON.stringify(cli) } }));
  const inventoryPath = join(root, 'inventory.json');
  writeFileSync(inventoryPath, JSON.stringify(captured));
  const result = spawnSync('npm', ['run', '--silent', 'api:scaffold', '--', '--owner', backend, '--dry-run',
    '--inventory', inventoryPath], { cwd: root, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  const dry = JSON.parse(result.stdout);
  const contract = parse(dry.proposals.find(proposal => proposal.path.endsWith('.yml')).bytes);
  expect(expandContractManifest(contract).errors).toEqual([]);
  expect(contract.operations).toHaveLength(rows.length);
  expect(contract.operations.every(operation => /^[A-Za-z0-9][A-Za-z0-9_.-]{0,121}$/.test(operation.operationId))).toBe(true);
  const ids = contract.operations.map(operation => operation.operationId);
  expect(new Set(ids).size).toBe(3);
  expect(dry.writes).toEqual([]);
  expect(existsSync(join(root, backend, 'api.contract.yml'))).toBe(false);
  expect(existsSync(join(root, backend, 'api.contract.test.mjs'))).toBe(false);
});

it('keeps existing valid owner labels stable and produces distinct IDs across registered roots', () => {
  const sources = [...PUBLIC_OWNER_ENTRIES, '__backend/router.mjs', 'frontend/router.mjs', 'shared/router.mjs', 'tools/router.mjs'];
  const index = inventoryOwnerIndex(sources.map(source => ({ owner: 'legacy', source })));
  const roots = [...new Set(index.map(entry => entry.root).filter(Boolean))].sort();
  const rows = roots.map(owner => {
    mkdirSync(join(root, owner), { recursive: true });
    return { ...parent, owner, source: owner + '/router.mjs', observed: true, operation: 'GET /same' };
  });
  const ids = rows.map(row => {
    const result = scaffoldApiContract({ owner: row.owner, inventory: { rows }, root });
    const contract = parse(result.proposals.find(proposal => proposal.path.endsWith('.yml')).bytes);
    expect(expandContractManifest(contract).errors).toEqual([]);
    const [{ operationId }] = contract.operations;
    const label = row.owner.split('/').at(-1).slice(0, 45);
    if (/^[A-Za-z0-9]/.test(label)) {
      const digest = createHash('sha256').update(JSON.stringify([row.owner, row.channel, row.operation])).digest('hex').slice(0, 24);
      expect(operationId).toBe(label + '.' + row.channel + '.' + digest);
    }
    return operationId;
  });
  expect(new Set(ids).size).toBe(rows.length);
});

it('writes unresolved operation variants with stable parent and alias IDs and test TODOs', () => {
  const written = generate(root, 'write');
  expect(written.writes).toHaveLength(2);
  const contract = parse(readFileSync(manifest, 'utf8'));
  expect(contract).toMatchObject({ owner, version: 1, permissions: [] });
  expect(contract.operations).toHaveLength(3);
  const [alias, map, remove] = contract.operations;
  expect(map.operationId).toBe(remove.operationId);
  expect(map.operationId).not.toBe(alias.operationId);
  expect(contract.operations.every(row => row.access === 'unresolved' && row.action === null)).toBe(true);
  expect(map.reason).toContain('probe.map');
  const compiled = compileContracts({ catalog: new ActionCatalog(), manifests: [contract], rows: inventory(capture).rows });
  expect(compiled.permissions).toEqual([]);
  expect(compiled.issues.filter(issue => issue.code === 'unresolved')).toHaveLength(3);
  expect(compiled.issues).not.toContainEqual(expect.objectContaining({ code: 'invalid_manifest' }));
  expect(map.reason).toMatch(/permission.*resolver.*scope.*defaultRoles.*effects/i);
  const skeleton = readFileSync(stub, 'utf8');
  expect(skeleton.match(/it\.todo\(/g)).toHaveLength(6);
  expect(skeleton).toContain('allow');
  expect(skeleton).toContain('deny');
  const second = generate(root);
  expect(second.proposals).toEqual(written.proposals);
});

it('reports source and preserves both edited files byte for byte on repeat', () => {
  generate(root, 'write');
  writeFileSync(manifest, '# contributor edit\n');
  writeFileSync(stub, '// contributor edit\n');
  const repeated = generate(root, 'write');
  expect(repeated.writes).toEqual([]);
  expect(repeated.collisions).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: `${owner}/api.contract.yml`, sources: [source] }),
    expect.objectContaining({ path: `${owner}/api.contract.test.mjs`, sources: [source] }),
  ]));
  expect(readFileSync(manifest, 'utf8')).toBe('# contributor edit\n');
  expect(readFileSync(stub, 'utf8')).toBe('// contributor edit\n');
});

it('refuses empty inventory and owner paths escaping checkout via symlink', () => {
  expect(() => scaffoldApiContract({ owner, inventory: { rows: [] }, root })).toThrow(/empty/i);
  const outsider = mkdtempSync(join(tmpdir(), 'scaffold-outside-'));
  try {
    rmSync(join(root, owner), { recursive: true });
    symlinkSync(outsider, join(root, owner));
    expect(() => generate(root, 'write')).toThrow(/checkout|contain/i);
    expect(existsSync(join(outsider, 'api.contract.yml'))).toBe(false);
  } finally { rmSync(outsider, { recursive: true, force: true }); }
});


it('batches a legacy owner from recorded sources in ascending root order and skips unknown sources', () => {
  const other = '__app_modules/media/art';
  const otherSource = `${other}/server/routes.mjs`;
  mkdirSync(join(root, other, 'server'), { recursive: true });
  writeFileSync(join(root, otherSource), '');
  const rows = [
    { ...parent, owner: 'legacy', source, observed: true },
    { ...parent, owner: 'legacy', source: null, observed: true, operation: 'GET /unknown' },
    { ...parent, owner: 'legacy', source: otherSource, observed: true, operation: 'GET /other' },
  ];
  expect(inventoryOwnerIndex(rows)).toEqual(expect.arrayContaining([
    { owner: 'legacy', source, root: owner },
    { owner: 'legacy', source: otherSource, root: other },
    { owner: 'legacy', source: null, root: null },
  ]));
  const result = scaffoldApiContract({ owner: 'legacy', inventory: { rows }, root, mode: 'write' });
  expect(result.writes).toEqual([
    `${other}/api.contract.yml`, `${other}/api.contract.test.mjs`, `${owner}/api.contract.yml`, `${owner}/api.contract.test.mjs`,
  ]);
  expect(result.skipped).toEqual([expect.objectContaining({ operation: 'GET /unknown', reason: 'unknown owner root' })]);
  expect(parse(readFileSync(join(root, other, 'api.contract.yml'), 'utf8')).owner).toBe(other);
});


it('selects all observed rows sharing a registered root regardless of legacy owner label', () => {
  const rows = [
    { ...parent, owner: 'device', observed: true },
    { ...parent, owner: 'trigger', observed: true, operation: 'POST /trigger' },
    { ...parent, owner: 'trigger', observed: false, operation: 'GET /retired' },
  ];
  const result = scaffoldApiContract({ owner: 'device', inventory: { rows }, root });
  const contract = parse(result.proposals.find(item => item.path.endsWith('.yml')).bytes);
  expect(contract.operations.map(row => row.operation)).toEqual(['POST /items', 'POST /trigger']);
  expect(result.skipped).toEqual([expect.objectContaining({ operation: 'GET /retired', reason: 'unmounted' })]);
});

it('leaves unregistered module roots unresolved even when the directory exists', () => {
  const unknown = '__capabilities/unregistered';
  const unknownSource = `${unknown}/router.mjs`;
  mkdirSync(join(root, unknown), { recursive: true });
  writeFileSync(join(root, unknownSource), '');
  const rows = [
    { ...parent, owner: 'legacy', source: unknownSource, observed: true },
    { ...parent, owner: unknown, source: unknownSource, observed: true },
    { ...parent, owner: unknown, source, observed: true },
  ];
  expect(inventoryOwnerIndex(rows).every(entry => entry.root === null)).toBe(true);
  expect(() => scaffoldApiContract({ owner: 'legacy', inventory: { rows }, root, mode: 'write' })).toThrow(/registered root/);
  expect(() => scaffoldApiContract({ owner: unknown, inventory: { rows }, root, mode: 'write' })).toThrow(/registered root/);
  expect(existsSync(join(root, unknown, 'api.contract.yml'))).toBe(false);
});

it('flags shared registered actions for explicit review without proposing permission imports or definitions', () => {
  const other = '__app_modules/household/agenda';
  const action = 'admin.content.read';
  const mounted = [owner, other].map((sourceOwner, index) => {
    const binding = { surfaceId: 'http.content', channel: 'http', operation: 'GET /fixture/' + index,
      owner: 'content', action, kind: 'data', projectionId: 'admin.content.read.response' };
    return { ...binding, sourceOwner, source: sourceOwner + '/router.mjs', mountedBinding: binding };
  });
  const captured = inventory({ mounted, registrations: { surfaces: mounted.map(row => row.mountedBinding) } });
  const result = scaffoldApiContract({ owner, inventory: captured, root });
  const proposal = parse(result.proposals.find(row => row.path.endsWith('api.contract.yml')).bytes);
  expect(proposal.permissions).toEqual([]);
  expect(proposal.operations[0]).toMatchObject({ action: null, access: 'unresolved' });
  expect(proposal.operations[0].reason).toContain('sharedWith and permissionRef');
  expect(proposal.operations[0]).not.toHaveProperty('permissionRef');
});
