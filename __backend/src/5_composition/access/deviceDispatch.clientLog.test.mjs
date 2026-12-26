import { describe, expect, it } from 'vitest';
import { createClientLogRouter } from '#api/v1/routers/clientLog.mjs';
import { deviceBinding } from './deviceDispatch.mjs';

describe('client log access binding', () => {
  it('recognizes embedded device proof when the root mount has a trailing slash', () => {
    const router = createClientLogRouter({ ingest() {}, checkDeviceToken() { return true; } });
    const layer = router.stack.find(row => row.route?.path === '/');
    const policy = { id: 'client-log.write', owner: 'client-log' };

    expect(deviceBinding('/api/v1/client-log', policy, layer)).toBe('device-log');
    expect(deviceBinding('/api/v1/client-log/', policy, layer)).toBe('device-log');
  });
});
