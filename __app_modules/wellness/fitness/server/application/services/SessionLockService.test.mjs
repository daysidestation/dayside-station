// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { SessionLockService } from './SessionLockService.mjs';

describe('SessionLockService — write eligibility', () => {
  it('never grants the lock to a client that may not write sessions', () => {
    const locks = new SessionLockService();
    const r = locks.acquire('s1', 'mirror-tab', { eligible: false });
    expect(r.granted).toBe(false);
    expect(r.ineligible).toBe(true);
    expect(locks.check('s1')).toBeNull();
  });

  it('an ineligible client that asks first does not lock out the eligible one', () => {
    const locks = new SessionLockService();
    locks.acquire('s1', 'mirror-tab', { eligible: false });
    const r = locks.acquire('s1', 'kiosk', { eligible: true });
    expect(r).toEqual({ granted: true, leader: 'kiosk' });
  });

  it('defaults to eligible so existing callers are unchanged', () => {
    const locks = new SessionLockService();
    expect(locks.acquire('s1', 'a').granted).toBe(true);
    expect(locks.acquire('s1', 'b').granted).toBe(false);
  });
});
