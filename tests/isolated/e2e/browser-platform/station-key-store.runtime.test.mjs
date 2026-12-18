import { build } from 'esbuild';
import { expect, test } from '@playwright/test';

const origin = 'https://station.test';
let bundle;
test.beforeAll(async () => {
  const result = await build({
    stdin: { contents: [
      "export * from './stationKey.js'",
      "export * from './stationKeyStore.js'",
      "export * from './stationPairingService.js'",
    ].join('\n'), resolveDir: 'frontend/src/composition/screens' },
    alias: { '@shared-contracts': './shared/contracts' },
    format: 'esm', bundle: true, write: false,
  });
  bundle = result.outputFiles[0].text;
});

test('persists scoped keys and coordinates renewal and revocation across two open tabs', async ({ context, page }) => {
  let sessions = 0, active = false, revoked = false;
  await context.route('**/*', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/module.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<title>Station fixture</title>' });
    if (path === '/api/v1/screens/office') return route.fulfill({ status: active && !revoked ? 200 : 401, json: {} });
    if (path.endsWith('/challenge')) return route.fulfill({ status: revoked ? 401 : 200, json: { challenge: 'challenge' } });
    if (path.endsWith('/browser-session')) {
      active = true;
      sessions++;
      return route.fulfill({ status: 204 });
    }
    return route.abort();
  });

  const tab2 = await context.newPage();
  const open = async (tab, url = origin) => {
    await tab.goto(url);
    await tab.evaluate(async () => {
      const { createStationKeyStore, createStationKey, refreshStation } = await import('/module.js');
      window.storeFor = (overrides = {}) => createStationKeyStore({ householdId: 'home', screenId: 'office', ...overrides });
      window.enroll = async () => window.storeFor().put({
        ...await createStationKey(), credentialId: 'cred-1', claim: 'one-use', token: 'bearer', cookie: 'session',
      });
      window.renew = () => refreshStation({ screenId: 'office', storage: window.storeFor() });
    });
  };
  await open(page);
  await page.evaluate(() => window.enroll());
  await open(tab2);
  const record = await tab2.evaluate(async () => {
    const record = await window.storeFor().get();
    return { fields: Object.keys(record), extractable: record.privateKey.extractable };
  });
  expect(record.extractable).toBe(false);
  expect(record.fields).toEqual(expect.arrayContaining(['credentialId', 'privateKey']));
  for (const field of ['claim', 'cookie', 'token']) expect(record.fields).not.toContain(field);
  for (const scope of [{ householdId: 'other' }, { screenId: 'other' }, { origin: 'https://other.test' }]) {
    expect(await tab2.evaluate(scope => window.storeFor(scope).get(), scope)).toBeUndefined();
  }
  const other = await context.newPage();
  await open(other, 'https://other.test');
  expect(await other.evaluate(() => window.storeFor({ origin: 'https://station.test' }).get())).toBeUndefined();

  const both = () => Promise.all([page, tab2].map(tab => tab.evaluate(() => window.renew())));
  expect(await both()).toEqual([true, true]);
  expect(sessions).toBe(1);
  // Both tabs wake inside the renewal window while the cookie still works.
  await page.evaluate(async () => {
    const store = window.storeFor();
    await store.put({ ...await store.get(), renewAfter: Date.now() - 1 });
  });
  expect(await both()).toEqual([true, true]);
  expect(sessions).toBe(2);
  revoked = true;
  expect(await both()).toEqual([false, false]);
  expect(await page.evaluate(() => window.storeFor().get())).toBeUndefined();
  expect(sessions).toBe(2);
});
