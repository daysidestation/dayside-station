import { expect, it } from 'vitest';
import { createFleetRouter } from './fleet.mjs';

it('prevents caching a private detail response', async () => {
  const router = createFleetRouter({ deviceRegistry: { detail: async () => ({ info: [] }) } });
  const headers = {};
  await new Promise((resolve, reject) => router({ url: '/server', method: 'GET', query: {} }, {
    set: (name, value) => { headers[name] = value; },
    json: resolve,
  }, reject));
  expect(headers['Cache-Control']).toContain('no-store');
});
