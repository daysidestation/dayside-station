// A stored mix that cannot be used is served from defaults held in memory. A
// read must not save those defaults over it (DS2).
import { describe, expect, it, vi } from 'vitest';
import { DeviceMixAccess } from './DeviceMixAccess.mjs';

const build = (loaded) => {
  const repository = { load: vi.fn(async () => loaded), save: vi.fn(async () => {}) };
  const access = new DeviceMixAccess({
    repository, now: () => 1,
    settings: { forDevice: () => ({ known: true, configured: true, settings: { defaults: {} } }) },
  });
  return { repository, access };
};

describe('DeviceMixAccess', () => {
  it('serves an unreadable mix from defaults and saves nothing for a read', async () => {
    const { access, repository } = build({ unreadable: true });
    const seen = await access.withMix('screen-a', async ({ mix }) => ({ result: mix.toRecord().deviceId }));
    expect(seen).toBe('screen-a');
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('saves when a person changes that mix', async () => {
    const { access, repository } = build({ unreadable: true });
    await access.withMix('screen-a', async () => ({ result: 'changed', dirty: true }));
    expect(repository.save).toHaveBeenCalledTimes(1);
  });

  it('still saves the seed of a device that has no mix yet', async () => {
    const { access, repository } = build(null);
    await access.withMix('screen-a', async () => ({ result: 'read' }));
    expect(repository.save).toHaveBeenCalledTimes(1);
  });
});
