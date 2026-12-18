// Announcements update only the reporting screen. Idle unnamed browsers stay unregistered.
import { describe, it, expect, vi } from 'vitest';
import { ScreenRegistryService } from "./ScreenRegistryService.mjs";

const NOW = Date.parse('2026-10-03T12:00:00.000Z');

function memoryStore(initial = { screens: {}, aliases: {} }) {
  let state = structuredClone(initial);
  return { load: vi.fn(async () => structuredClone(state)), save: vi.fn(async (next) => { state = structuredClone(next); }), get state() { return state; } };
}

function progressStore(records) {
  const data = new Map(records.map((r) => [`${r.namespaceId}|${r.progress.contentId}`, structuredClone(r)]));
  return {
    data,
    listAllProgress: vi.fn(async () => [...data.values()].map((r) => structuredClone(r))),
    updateSpots: vi.fn(async (contentId, ns, update) => {
      const rec = data.get(`${ns}|${contentId}`);
      const next = update({ spots: { ...(rec.progress.spots || {}) }, lastDevice: rec.progress.lastDevice ?? null });
      if (!next) return false;
      rec.progress = { ...rec.progress, spots: next.spots, ...(next.lastDevice !== undefined ? { lastDevice: next.lastDevice } : {}) };
      return true;
    }),
  };
}

const build = ({ store = memoryStore(), progress = null } = {}) => new ScreenRegistryService({
  store, configuredScreens: { list: () => [] }, progress, clock: { now: () => NOW },
  logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
});

describe('ScreenRegistryService.announce', () => {
  it('does not register a browser nobody named until it plays', async () => {
    const store = memoryStore();
    const service = build({ store });
    expect(await service.announce({ id: 'browser:aaaa1111' })).toBe(null);
    expect(store.state.screens).toEqual({});
    const played = await service.announce({ id: 'browser:aaaa1111', playing: true });
    expect(played).toMatchObject({ id: 'browser:aaaa1111', name: 'Browser aaaa1111' });
    const named = await service.announce({ id: 'browser:bbbb2222', name: 'Kitchen tablet' });
    expect(named.name).toBe('Kitchen tablet');
  });

  it('keeps legacy placeholder ghosts out of the main list', async () => {
    const store = memoryStore({ screens: { 'browser:ghost': { name: 'Browser ghost123', lastSeen: new Date(NOW).toISOString() } }, aliases: {} });
    const view = await build({ store }).list({});
    expect(view.screens).toEqual([]);
    expect(view.unnamed.map((s) => s.id)).toEqual(['browser:ghost']);
  });

  it('ignores a previous id and preserves its progress', async () => {
    const progress = progressStore([{ namespaceId: 'plex/1', progress: {
      contentId: 'plex:1', playhead: 50, lastDevice: 'browser:old', spots: { 'browser:old': { playhead: 50 } },
    } }]);
    const service = build({ progress });
    const screen = await service.announce({ id: 'browser:current', name: 'Kitchen', previousId: 'browser:old' });
    expect(screen.aliases).toEqual([]);
    expect([...progress.data.values()][0].progress.spots).toEqual({ 'browser:old': { playhead: 50 } });
    expect(await service.resolve('browser:old')).toBe('browser:old');
  });

  it('cannot announce, rename or change the room of another screen through an old merged id', async () => {
    const store = memoryStore({ screens: { 'browser:live': { name: 'Studio' } }, aliases: { 'browser:former': { into: 'browser:live' } } });
    const service = build({ store });
    for (const edit of [
      () => service.announce({ id: 'browser:former', playing: true }),
      () => service.rename({ id: 'browser:former', self: true, name: 'Other' }),
      () => service.setRoom({ id: 'browser:former', self: true, room: 'Other' }),
    ]) await expect(edit()).rejects.toMatchObject({ code: 'FOREIGN_SCREEN' });
    expect(store.state.screens).toEqual({ 'browser:live': { name: 'Studio' } });
  });

  it('never folds away a named screen another device is known by', async () => {
    const store = memoryStore();
    const service = build({ store });
    await service.announce({ id: 'browser:other', name: "Dad's laptop" });
    const screen = await service.announce({ id: 'browser:client-1', name: 'Kitchen tablet', previousId: 'browser:other' });
    expect(screen.aliases).toEqual([]);
    expect(await service.resolve('browser:other')).toBe('browser:other');
  });
});
