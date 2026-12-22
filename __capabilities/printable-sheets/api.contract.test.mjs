import { expect, it, vi } from 'vitest';
import { routerFixture } from '../../tests/_lib/api-contract/routerFixture.mjs';
import { createPrintableSheetsRuntime } from './server/composition.mjs';

const path = '/api/v1/sheets/example.pdf', route = '/api/v1/sheets/{id}.pdf';
const log = { debug() {}, info() {}, warn() {}, error() {} };

it('renders a sheet only for a caller holding the household grant', async () => {
  // The real service, layout and PDF renderer over one spied provider.
  const provider = vi.fn(async () => [{ code: 'example:1', label: 'Example one' }]);
  const runtime = () => createPrintableSheetsRuntime({ rootLogger: { child: () => log }, loadProviders: async () => () => ({ example: provider }),
    getConfig: () => ({ sheets: { example: { title: 'Example', blocks: [{ source: 'example', grid: { cols: 2, rows: 2 } }] } } }) });
  const { as, grant, valid, compiled, state } = await routerFixture({ owner: '__capabilities/printable-sheets', count: 2,
    owned: row => row.surfaceId === 'http.sheets', mount: async app => app.use('/api/v1/sheets', await runtime()) });
  const member = as('member');
  await as(null).get(path).expect(401);
  await member.get(path).expect(403);
  expect(provider).not.toHaveBeenCalled();
  grant('sheets.read');
  const pdf = await member.get(path).buffer(true).expect(200);
  expect(compiled.openApi.paths[route].get.responses[200].content).toHaveProperty([pdf.headers['content-type']]);
  expect(Buffer.from(pdf.body).subarray(0, 5).toString()).toBe('%PDF-');
  await member.head(path).expect(200);
  valid('get', route, await member.get('/api/v1/sheets/missing.pdf').expect(404));
  provider.mockRejectedValueOnce(new Error('unprintable code'));
  valid('get', route, await member.get(path).expect(500));
  state.current = false;
  provider.mockClear();
  await member.get(path).expect(403);
  expect(provider).not.toHaveBeenCalled();
});
