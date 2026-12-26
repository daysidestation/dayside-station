import { test, expect } from '@playwright/test';
import { ORIGIN } from '../../../scripts/access/e2e/browser.mjs';
import { responseTo, select, withSignedInAdmin } from './iamAdminFixture.mjs';

test.use({ screenshot: 'off', trace: 'off', video: 'off' });

const explorer = '/api/v1/admin/api-explorer';
const path = '/api/v1/automotive/service-types';
const decision = ({ effect, reason, policyRevision }) => ({ effect, reason, policyRevision });

test('same context same decision', async () => {
  test.setTimeout(360_000);
  await withSignedInAdmin(async ({ page, calls, outcomes }) => {
    const press = name => page.getByRole('button', { name, exact: typeof name === 'string' }).press('Enter');
    const sends = () => calls.filter(row => row.path.split('?')[0] === path).length;
    const visible = text => expect(page.getByText(text, { exact: true }).first()).toBeVisible();
    await select(page, 'Principal', 'admin', /^admin\s*·\s*person$/i);
    await select(page, 'Permission', 'automotive.read', /^automotive\.read$/);
    const matrix = await responseTo(page, '/api/v1/admin/access/effective', () => press('Explain access'));
    const request = matrix.request().postDataJSON();
    expect(request.subject).toEqual({ kind: 'person', id: 'admin' });
    expect(request.action).toBe('automotive.read');
    expect(request.resource).toEqual({ type: 'router', id: 'automotive', householdId: 'default' });
    const result = await matrix.json();
    expect(result).toMatchObject({ conditional: false, effect: 'allow', policyRevision: request.revision });
    await visible('Policy revision ' + result.policyRevision);

    const catalog = await responseTo(page, explorer + '/catalog', () =>
      page.goto(ORIGIN + '/admin/developer/api-explorer', { waitUntil: 'domcontentloaded' }));
    const operation = (await catalog.json()).openApi.paths[path].get;
    const id = operation['x-dayside-iam'].registeredOperationId ?? operation.operationId;
    expect(id).toBeTruthy();
    await page.getByLabel('Search operations', { exact: true }).fill(path);
    await press(/^GET .*service-types/i);
    await press('Load example');
    const simulation = await responseTo(page, explorer + '/explain', () => press('Simulate access'));
    const preview = await simulation.json();
    expect(preview).toMatchObject({ mode: 'simulation', conditional: false, ...decision(result) });
    await visible('Policy revision ' + result.policyRevision);
    await visible('Simulation request ID: ' + simulation.headers()['x-request-id']);
    expect(sends()).toBe(0);

    const dispatched = await responseTo(page, path, () => press('Send request'));
    await visible('HTTP 200');
    await visible('Request ID: ' + dispatched.headers()['x-request-id']);
    expect(sends()).toBe(1);
    const rows = await outcomes();
    const versions = new Set(), ids = new Set();
    for (const [answer, mode] of [[simulation, 'simulation'], [dispatched, 'live']]) {
      const requestId = answer.headers()['x-request-id'];
      expect(requestId).toBeTruthy();
      ids.add(requestId);
      const matches = rows.filter(row => row.requestId === requestId && row.operationId === id);
      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject({ mode, ...decision(result) });
      expect(matches[0].catalogVersion).toEqual(expect.any(String));
      versions.add(matches[0].catalogVersion);
    }
    expect(ids.size).toBe(2);
    expect(versions.size).toBe(1);
  });
});
