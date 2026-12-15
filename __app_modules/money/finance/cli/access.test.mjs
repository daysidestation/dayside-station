import { describe, it, expect, vi } from 'vitest';
import { readBuxferCredsDirect } from './access.mjs';

describe('readBuxferCredsDirect', () => {
  it('prefers the env pair and never opens the provider', async () => {
    const open = vi.fn();
    const out = await readBuxferCredsDirect({ env: { BUXFER_EMAIL: 'a@example.com', BUXFER_PASSWORD: 'p' }, openSecretsFn: open });
    expect(out).toEqual({ email: 'a@example.com', password: 'p' });
    expect(open).not.toHaveBeenCalled();
  });

  it('reads the household buxfer credential from the resolved data dir', async () => {
    const open = vi.fn(async () => ({ getHouseholdAuth: (n) => (n === 'buxfer' ? { email: 'a@example.com', password: 'p' } : null) }));
    const out = await readBuxferCredsDirect({ env: { DAYSIDE_BASE_PATH: '/base' }, openSecretsFn: open });
    expect(out).toEqual({ email: 'a@example.com', password: 'p' });
    expect(open.mock.calls[0][0].dataDir).toBe('/base/data');
  });

  it('names what is missing without echoing provider text', async () => {
    const none = async () => ({ getHouseholdAuth: () => ({ email: 'x' }) });
    await expect(readBuxferCredsDirect({ env: { DAYSIDE_BASE_PATH: '/b' }, openSecretsFn: none })).rejects.toThrow(/email \+ password/);
    const broken = async () => { throw new Error('boom'); };
    await expect(readBuxferCredsDirect({ env: { DAYSIDE_BASE_PATH: '/b' }, openSecretsFn: broken })).rejects.toThrow(/unreadable/);
  });
});
