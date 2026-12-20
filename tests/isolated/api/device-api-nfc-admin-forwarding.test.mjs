// The phone's tag admin route answered 503 NOT_READY in production because the
// composition took phoneNfcAdmin but never handed it to the router. Keep both
// sides of the hand-off named, the way phoneNfcTaps is.
import { readFileSync } from 'node:fs';
import { describe, test, expect } from 'vitest';

const src = readFileSync(new URL('../../../__backend/src/5_composition/modules/deviceApi.mjs', import.meta.url), 'utf8');

describe('createDeviceApiRouter forwards the NFC ports', () => {
  test.each(['phoneNfcTaps', 'phoneNfcAdmin'])('%s is accepted and passed to the router', (name) => {
    expect(src).toMatch(new RegExp(`^\\s+${name} = null,`, 'm'));
    expect(src).toMatch(new RegExp(`^\\s+${name},$`, 'm'));
  });
});

test('app composes both admin transports over one registry and usage service', () => {
  const app = readFileSync(new URL('../../../__backend/src/app.mjs', import.meta.url), 'utf8');
  expect(app).toContain('nfcManager: phoneNfcTagAdmin.manager');
  expect(app).toMatch(/createPhoneNfcTagAdmin\(\{[^}]*tags: triggerTagRegistry[^}]*nfcUsage/);
});
