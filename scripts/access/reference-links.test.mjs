import { createAccessModel } from '../../__capabilities/iam/server/public.mjs';
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';
import { expect, it } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { inventory } from '#composition/access/operationInventory.mjs';
import { inspectInstalledCli } from '#composition/access/workloadSurfaceInventory.mjs';
import { registerWorkloadPolicies } from '#composition/access/workloadPolicies.mjs';
import { readContractManifests } from '#composition/access/accessModelSources.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { requestExample } from '../../frontend/src/modules/Admin/Explorer/schema.mjs';
import { referenceLinks } from './reference-links.mjs';

it('checks the contributor mapping, example payloads and scheduled target against their owners', () => {
  const guide = readFileSync('__docs/reference/api/README.md', 'utf8');
  const mapping = yaml.load(guide.match(/```yaml\n([\s\S]*?)```/)[1]);
  const payloads = [...guide.matchAll(/```json\n([\s\S]*?)```/g)].map(match => JSON.parse(match[1]));
  const [tags, backend] = readContractManifests(['__capabilities/device-dispatch', '__backend']);
  const household = tags.operations.filter(row => row.operationId === 'nfc.household');
  expect(household.find(row => row.variant === 'map')).toMatchObject(mapping);
  expect(payloads.map(value => value.op)).toEqual(['read', 'map']);
  for (const value of payloads) {
    const op = household.find(row => row.variant === value.op);
    const media = op.http.requestBody.content['application/json'];
    expect(requestExample({}, media, op.selector).value).toEqual(value);
    expect(validateApiPayload(media.schema, value, {})).toEqual([]);
    expect(guide).toContain('/admin/developer/api-explorer?operation=nfc.household~' + value.op);
  }
  const job = backend.operations.find(row => row.operation === 'fitness:recap-sweep');
  expect(job).toMatchObject({ surfaceId: 'delegated-job', action: 'job.run',
    registeredDispatch: { workloadAuthority: 'agent_scheduler', effectTarget: 'job.fitness.recap-sweep' } });
  for (const field of [job.surfaceId, job.operation, job.action, job.registeredDispatch.workloadAuthority, job.registeredDispatch.effectTarget]) {
    expect(guide).toContain('`' + field + '`');
  }
});

function fixture() {
  const operation = { operationId: 'sample', operation: 'GET /api/v1/sample', surfaceId: 'http.sample',
    channel: 'http', access: 'public', reason: 'Public status', action: null, variant: '', owner: '__backend' };
  const manifests = [{ owner: operation.owner, operations: [operation], permissions: [] }];
  const entry = { operationId: 'sample', 'x-dayside-iam': { variants: { '': { action: null, access: 'public' } } } };
  const paths = { '/api/v1/sample': { get: entry } };
  const inventory = { rows: [operation] };
  const compiled = { operations: [operation], openApi: { paths } };
  return { paths, operation, entry, compiled, run: () => referenceLinks(inventory, compiled, manifests) };
}

it('reports missing and stale references in both directions', () => {
  const { run, compiled } = fixture();
  expect(run().issues).toEqual([]);
  compiled.operations = [];
  expect(run().issues.map(issue => issue.code)).toEqual(['orphan-admin', 'orphan-http', 'missing-reference']);
});

it('keeps documentation, explicit refusal and mismatched destinations separate', () => {
  const { paths, run, operation, entry } = fixture();
  entry.parameters = [{ required: true, name: 'proof', in: 'header' }];
  expect(run().rows[0].explorer).toBe('documentation-only');
  operation.access = 'refused';
  entry['x-dayside-iam'].variants[''].access = 'refused';
  expect(run()).toMatchObject({ complete: true, rows: [{ explorer: 'refused' }] });
  expect(run().rows[0].explorerUrl).toBeUndefined();
  operation.reason = '';
  expect(run().issues[0].code).toBe('rationale');
  paths['/api/v1/old'] = paths['/api/v1/sample'];
  expect(run().issues.map(issue => issue.code)).toContain('duplicate-publication');
});

it('blocks a new CLI selector until its arguments, result and errors are documented', () => {
  const { operation, run, paths } = fixture();
  delete paths['/api/v1/sample'];
  Object.assign(operation, { channel: 'cli', operation: 'dscli concierge satellites',
    registeredDispatch: { workloadAuthority: 'delegated-cli', projectionId: 'sample.result',
      source: 'tools/cli/commands/concierge.mjs' } });
  expect(run()).toMatchObject({ complete: true, rows: [{ dispatch: { reference: {
    input: 'No arguments', output: '{satellites[], count}', errors: 'config_error',
  } } }] });
  operation.operation = 'dscli concierge unknown';
  expect(run().issues).toContainEqual({ id: 'sample', code: 'dispatch-reference' });
});

it('renders every installed CLI selector with the reviewed command reference and source', async () => {
  const catalog = new ActionCatalog();
  const { mounted: installed, opaque } = await inspectInstalledCli(catalog);
  expect(opaque).toEqual([]);
  const { mounted } = registerWorkloadPolicies(catalog, installed, { scopedCli: true });
  const capture = () => inventory({ mounted, registrations: catalog.inventory() });
  const compiled = compileContracts({ catalog, manifests: loadContractManifests(['tools']), rows: capture().rows });
  expect(compiled.issues).toEqual([]);
  // Compilation binds the installed selectors to their canonical contract owner.
  const observed = capture();
  expect(observed.issues).toEqual([]);
  const report = referenceLinks(observed, compiled, readContractManifests(['tools']));
  expect(report.issues).toEqual([]);
  expect(report.rows).toHaveLength(installed.length);
  expect(report.rows.find(row => row.id === 'cli.device.hold')).toMatchObject({
    operation: 'dscli device hold', action: 'cli.device.hold',
    dispatch: { authority: 'delegated-cli', effectTarget: 'cli.device.hold', reference: {
      source: 'tools/cli/commands/device.mjs', input: 'ID --allow-write [--minutes 1..60 | --end] [--interrupt]',
      output: '{id, heldSeconds}', errors: expect.stringContaining('invalid_number'),
    } },
  });
});

it('publishes selectors for standalone Explorer links and distinct socket and job interfaces', () => {
  const model = createAccessModel({ manifests: readContractManifests(['__capabilities/device-dispatch', '__backend']) });
  const read = model.operation('nfc.household~read');
  expect(read).toMatchObject({ variant: 'read', selector: { in: 'body', name: 'op', value: 'read' } });
  const plain = model.operationTree({ channel: 'http', rows: true }).items.find(row => row.variant === '');
  expect(model.operation(plain.id).variant).toBe('');
  const job = model.operation('job.fitness.recap-sweep').dispatch.reference;
  expect(job.input).toContain('fitness:recap-sweep');
  expect(job.output).toContain('principalId');
  expect(job.errors).toContain('Job scope unavailable');
  const socket = model.operation('socket.publish.media.command').dispatch.reference;
  expect(socket.input).toContain('contentId');
  expect(socket.output).toContain('no direct reply');
});
