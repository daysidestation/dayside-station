import { describe, it, expect, vi } from 'vitest';
import { ScreenRegistryService } from "./ScreenRegistryService.mjs";
import { ScreenSignalsReader } from "./ScreenSignalsReader.mjs";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-10-03T12:00:00.000Z');

function memoryStore(initial = { screens: {}, aliases: {} }) {
  let state = structuredClone(initial);
  return {
    load: vi.fn(async () => structuredClone(state)),
    save: vi.fn(async (next) => { state = structuredClone(next); }),
    kept: [],
    async keepRemoved(rows) { this.kept.push(...structuredClone(rows)); },
    async lastRemoved(id = null) { return structuredClone(this.kept.findLast((row) => id === null || row.id === id) ?? null); },
    get state() { return state; },
  };
}

function build(overrides = {}) {
  const store = overrides.store ?? memoryStore();
  let now = overrides.startedAt ?? NOW;
  const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() };
  const service = new ScreenRegistryService({
    store,
    configuredScreens: { list: () => [
      { id: 'fleet:livingroom-tv', screenId: 'livingroom-tv', name: 'Living Room TV', room: 'Living Room', type: 'shield-tv', wakeable: true },
    ] },
    signals: overrides.signals ?? null,
    routines: overrides.routines ?? null,
    progress: overrides.progress ?? null,
    createMediaProgress: overrides.createMediaProgress ?? ((p) => ({ ...p })),
    clock: { now: () => now },
    logger,
  });
  now = NOW;
  return { service, store, logger, advance: (ms) => { now += ms; } };
}

describe('ScreenRegistryService', () => {
  it('lists configured screens and announced browsers in one household list', async () => {
    const { service } = build();
    await service.announce({ id: 'browser:aaaa1111', name: 'Kitchen tablet' });
    const view = await service.list({});
    expect(view.screens.map((s) => [s.id, s.name])).toEqual([
      ['browser:aaaa1111', 'Kitchen tablet'],
      ['fleet:livingroom-tv', 'Living Room TV'],
    ]);
  });

  it('an idle unnamed browser is not added', async () => {
    const { service, store } = build();
    expect(await service.announce({ id: 'browser:aaaa1111', name: 'Browser aaaa1111', playing: false })).toBeNull();
    expect(store.save).not.toHaveBeenCalled();
  });

  describe('dropping unnamed browsers', () => {
    const at = (days) => new Date(NOW - days * DAY).toISOString();
    const entry = (name, days, more) => ({ name, room: null, firstSeen: at(30), lastSeen: at(2), playedAt: at(days), renames: [], ...more });
    const named = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`browser:named${i}`, entry(`Tablet ${i}`, 30)]));
    /** The reader the station uses, over a play ledger that is read or fails. */
    const reader = (plays = [], { online = [] } = {}) => new ScreenSignalsReader({
      livenessService: { knownDeviceIds: () => online, getLastSnapshot: () => ({ lastSeenAt: at(0), online: true }) },
      playLedger: { plays: async () => { if (plays instanceof Error) throw plays; return plays; } },
      clock: { now: () => NOW }, logger: { warn: vi.fn() },
    });
    const sweep = async (screens, { signals = reader(), aliases = {}, routines, keep, running = HOUR } = {}) => {
      const store = memoryStore({ aliases, screens: { ...named, ...screens } });
      if (keep) store.keepRemoved = keep;
      const built = build({ store, signals, routines, startedAt: NOW - running });
      await built.service.announce({ id: 'browser:me', name: 'Kitchen tablet' });
      const left = Object.keys(store.state.screens).filter((id) => !id.startsWith('browser:named') && id !== 'browser:me');
      return { ...built, store, left, after: async () => { await built.service.announce({ id: 'browser:other', name: 'Den tablet' }); return Object.keys(store.state.screens); } };
    };

    it('one with no play in 24 h goes; a merged one or a routine\'s stays', async () => {
      const { left, store, logger } = await sweep({
        'browser:idle0001': entry('Browser idle0001', 2), 'browser:late0001': entry('Browser late0001', 0.5),
        'browser:merged': entry('Browser merged', 9), 'browser:routine1': entry('Browser routine1', 9),
      }, { aliases: { 'browser:old': { into: 'browser:merged', mergedAt: at(9) } },
        routines: { targeting: async (id) => (id === 'browser:routine1' ? [{ id: 'morning' }] : []) } });
      expect(left).toEqual(['browser:late0001', 'browser:merged', 'browser:routine1']);
      expect(logger.info).toHaveBeenCalledWith('media.screens.unnamed_forgotten', { householdId: null, id: 'browser:idle0001', lastSeen: at(2), reason: 'unnamed-not-played' });
      expect(store.kept).toEqual([{ id: 'browser:idle0001', name: 'Browser idle0001', lastSeen: at(2), removedAt: at(0), reason: 'unnamed-not-played', entry: entry('Browser idle0001', 2) }]);
    });

    it('one whose last play is only in the play ledger stays', async () => {
      const { left } = await sweep({ 'browser:heard001': entry('Browser heard001', 9) },
        { signals: reader([{ deviceId: 'browser:heard001', startedAt: at(1 / 24) }]) });
      expect(left).toEqual(['browser:heard001']);
    });

    it('all stay when the ledger cannot be read, and one with no known play stays', async () => {
      const old = { 'browser:idle0001': entry('Browser idle0001', 2) };
      const { left, logger } = await sweep(old, { signals: reader(new Error('disk')) });
      expect(left).toEqual(['browser:idle0001']);
      expect(logger.warn).toHaveBeenCalledWith('media.screens.unnamed_kept', expect.objectContaining({ why: 'plays-unread', error: 'disk' }));
      expect((await sweep(old, { signals: null })).left).toEqual(['browser:idle0001']);
      expect((await sweep({ 'browser:never001': entry('Browser never001', 0, { playedAt: undefined }) })).left).toEqual(['browser:never001']);
    });

    it('one with a room, and one that is online or was heard from in the last minutes, stay', async () => {
      const { left } = await sweep({
        'browser:room0001': entry('Browser room0001', 9, { room: 'Kitchen' }),
        'browser:live0001': entry('Browser live0001', 9),
        'browser:open0001': entry('Browser open0001', 9, { lastSeen: new Date(NOW - 10 * 60_000).toISOString() }),
      }, { signals: reader([], { online: ['browser:live0001'] }) });
      expect(left).toEqual(['browser:room0001', 'browser:live0001', 'browser:open0001']);
    });

    it('none goes in the first minutes after a start: an open tab has not reported in yet', async () => {
      const { left } = await sweep({ 'browser:idle0001': entry('Browser idle0001', 2) }, { running: 60_000 });
      expect(left).toEqual(['browser:idle0001']);
    });

    it('one pass a day takes the longest unplayed, at most a fifth of the list: a clock that jumped cannot empty it', async () => {
      const idle = (n) => `browser:idle000${n}`;
      const many = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [idle(i), entry(`Browser idle000${i}`, 9 - i)]));
      const { left, store, logger, advance, service, after } = await sweep(many);
      expect(left).toEqual([idle(3), idle(4), idle(5)]);
      expect(store.kept.map(({ id }) => id)).toEqual([idle(0), idle(1), idle(2)]);
      const warned = () => logger.warn.mock.calls.filter(([, data]) => data?.why === 'too-many').map(([, data]) => data);
      expect(warned()).toEqual([{ householdId: null, why: 'too-many', count: 6, dropped: 3, of: 19 }]);
      // The rest wait for tomorrow, also when the station starts again.
      expect(await after()).toContain(idle(3));
      await build({ store, signals: reader(), startedAt: NOW - HOUR }).service.announce({ id: 'browser:hall', name: 'Hall tablet' });
      expect(store.kept).toHaveLength(3);
      expect(warned()).toHaveLength(1);
      advance(DAY + HOUR);
      await service.announce({ id: 'browser:den', name: 'Den laptop' });
      expect(store.kept.map(({ id }) => id).slice(3)).toEqual([idle(3), idle(4), idle(5)]);
    });

    it('a short list still loses one', async () => {
      const store = memoryStore({ aliases: {}, screens: { 'browser:idle0001': entry('Browser idle0001', 2) } });
      await build({ store, signals: reader(), startedAt: NOW - HOUR }).service.announce({ id: 'browser:me', name: 'Kitchen tablet' });
      expect(Object.keys(store.state.screens)).toEqual(['browser:me']);
    });

    it('what stands in the way is said once a day, not at every write', async () => {
      const { logger, after } = await sweep({ 'browser:idle0001': entry('Browser idle0001', 2) }, { signals: reader(new Error('disk')) });
      await after();
      expect(logger.warn.mock.calls.filter(([, data]) => data?.why === 'plays-unread')).toHaveLength(1);
    });

    it('none goes when the copy cannot be kept', async () => {
      const { left, logger } = await sweep({ 'browser:idle0001': entry('Browser idle0001', 9) }, { keep: async () => { throw new Error('disk full'); } });
      expect(left).toEqual(['browser:idle0001']);
      expect(logger.warn).toHaveBeenCalledWith('media.screens.unnamed_kept', expect.objectContaining({ why: 'copy-failed', ids: ['browser:idle0001'], error: 'disk full' }));
    });

    it('restore puts a dropped one back as it stood, and it is not dropped again', async () => {
      const was = entry('Browser idle0001', 9, { renames: [{ from: 'A', to: 'Browser idle0001', at: at(20) }], source: 'seen' });
      const { left, service, store, after } = await sweep({ 'browser:idle0001': was });
      expect(left).toEqual([]);
      const { screen } = await service.restore({ id: 'browser:idle0001' });
      expect(screen).toMatchObject({ id: 'browser:idle0001', lastPlayed: at(9) });
      expect(store.state.screens['browser:idle0001']).toEqual({ ...was, retiredAt: null, restoredAt: at(0) });
      expect(await after()).toContain('browser:idle0001');
      await expect(service.restore({ id: 'browser:unknown' })).rejects.toMatchObject({ code: 'SCREEN_NOT_FOUND' });
    });

    it('restore of one that came back by itself keeps it too', async () => {
      const { service, store } = await sweep({ 'browser:late0001': entry('Browser late0001', 0.5) });
      await service.restore({ id: 'browser:late0001' });
      expect(store.state.screens['browser:late0001'].restoredAt).toBe(at(0));
    });

    it('restore of a merged one is refused, and leaves the one it is part of as it was', async () => {
      const { service, store } = await sweep({ 'browser:hall': entry('Hall tablet', 1, { retiredAt: at(1) }) },
        { aliases: { 'browser:old': { into: 'browser:hall', mergedAt: at(9) } } });
      await expect(service.restore({ id: 'browser:old' })).rejects.toMatchObject({ code: 'SCREEN_MERGED', message: 'It is part of “Hall tablet”. Unmerge it first.' });
      expect(store.state.screens['browser:hall'].retiredAt).toBe(at(1));
    });
  });

  it('an announce from a known screen does not rewrite the file every time', async () => {
    const { service, store, advance } = build();
    await service.announce({ id: 'browser:a', name: 'Kitchen tablet' });
    expect(store.save).toHaveBeenCalledTimes(1);
    advance(60_000);
    const again = await service.announce({ id: 'browser:a', name: 'Kitchen tablet' });
    expect(store.save).toHaveBeenCalledTimes(1);
    // ...yet the list shows the fresh lastSeen.
    expect(again.lastSeen).toBe(new Date(NOW + 60_000).toISOString());
    advance(11 * 60_000);
    await service.announce({ id: 'browser:a' });
    expect(store.save).toHaveBeenCalledTimes(2);
  });

  it('renaming a screen a routine targets needs confirmation; the routines are listed', async () => {
    const routines = { targeting: vi.fn(async (id) => (id === 'fleet:livingroom-tv' ? [{ id: 'automation:kitchen_button_1', name: 'Kitchen button 1' }] : [])) };
    const { service, store } = build({ routines });
    await expect(service.rename({ id: 'fleet:livingroom-tv', name: 'Den TV' }))
      .rejects.toMatchObject({ code: 'ROUTINES_TARGET', details: { routines: [{ id: 'automation:kitchen_button_1', name: 'Kitchen button 1' }] } });
    expect(store.save).not.toHaveBeenCalled();
    const done = await service.rename({ id: 'fleet:livingroom-tv', name: 'Den TV', confirm: true });
    expect(done.screen).toMatchObject({ id: 'fleet:livingroom-tv', name: 'Den TV', wasName: 'Living Room TV' });
    expect(done.routines).toHaveLength(1);
  });

  it('renaming a screen no routine targets goes straight through', async () => {
    const { service } = build({ routines: { targeting: async () => [] } });
    await service.announce({ id: 'browser:a', name: 'Old' });
    expect((await service.rename({ id: 'browser:a', name: 'New' })).screen.name).toBe('New');
  });

  it('retiring names the routines first, then retires on confirm', async () => {
    const routines = { targeting: vi.fn(async () => [{ id: 'automation:x', name: 'Morning' }]) };
    const { service } = build({ routines });
    await service.announce({ id: 'browser:a', name: 'Kitchen tablet' });
    await expect(service.retire({ id: 'browser:a' })).rejects.toMatchObject({ code: 'ROUTINES_TARGET' });
    const done = await service.retire({ id: 'browser:a', confirm: true });
    expect(done.screen.retiredAt).toBe(new Date(NOW).toISOString());
    expect((await service.list({})).retired.map((s) => s.id)).toEqual(['browser:a']);
  });

  /** An in-memory progress store with the adapter's updateSpots contract. */
  function progressStore(records) {
    const data = new Map(records.map((r) => [`${r.namespaceId}|${r.progress.contentId}`, structuredClone(r)]));
    return {
      data,
      listAllProgress: vi.fn(async () => [...data.values()].map((r) => structuredClone(r))),
      updateSpots: vi.fn(async (contentId, ns, update) => {
        const rec = data.get(`${ns}|${contentId}`);
        if (!rec) return false;
        const next = update({ spots: { ...(rec.progress.spots || {}) }, lastDevice: rec.progress.lastDevice ?? null });
        if (!next) return false;
        rec.progress = { ...rec.progress, spots: next.spots, ...(next.lastDevice !== undefined ? { lastDevice: next.lastDevice } : {}) };
        return true;
      }),
    };
  }
  const spotsOf = (store, id) => store.data.get(`plex/1|${id}`).progress;

  it('merging needs confirm: true and names the routines that point at either screen', async () => {
    const routines = { targeting: vi.fn(async (id) => (id === 'browser:new' ? [{ id: 'r', name: 'Morning radio' }] : [])) };
    const { service, store } = build({ routines });
    await service.announce({ id: 'browser:old', name: 'Kitchen tablet' });
    await service.announce({ id: 'browser:new', name: 'Kitchen tablet again' });
    const saves = store.save.mock.calls.length;
    await expect(service.merge({ fromId: 'browser:new', intoId: 'browser:old' }))
      .rejects.toMatchObject({ code: 'CONFIRM_REQUIRED', details: { action: 'merge', routines: [{ id: 'r', name: 'Morning radio' }] } });
    expect(store.save.mock.calls.length).toBe(saves);
  });

  it('merging folds the duplicate\'s spots (newest wins the screen\'s key, nothing dropped) and unmerge puts them back', async () => {
    const progress = progressStore([
      { namespaceId: 'plex/1', progress: { contentId: 'plex:1', playhead: 10, spots: { 'browser:new': { playhead: 50, lastPlayed: '2026-10-02 10:00:00' }, 'browser:old': { playhead: 5, lastPlayed: '2026-10-01 10:00:00' } }, lastDevice: 'browser:new' } },
      { namespaceId: 'plex/1', progress: { contentId: 'plex:2', playhead: 10, spots: { 'browser:old': { playhead: 7, lastPlayed: '2026-10-02 10:00:00' }, 'browser:new': { playhead: 1, lastPlayed: '2026-09-01 10:00:00' } }, lastDevice: 'browser:old' } },
      { namespaceId: 'plex/1', progress: { contentId: 'plex:3', playhead: 1, spots: { 'browser:new': { playhead: 9, lastPlayed: '2026-09-05 10:00:00' } }, lastDevice: 'browser:new' } },
    ]);
    const { service } = build({ progress });
    await service.announce({ id: 'browser:old', name: 'Kitchen tablet' });
    await service.announce({ id: 'browser:new', name: 'Kitchen tablet again' });
    const result = await service.merge({ fromId: 'browser:new', intoId: 'browser:old', confirm: true });
    expect(result.movedSpots).toBe(2);
    expect(spotsOf(progress, 'plex:1')).toMatchObject({
      spots: { 'browser:old': { playhead: 50, lastPlayed: '2026-10-02 10:00:00' }, 'browser:new': { playhead: 5, lastPlayed: '2026-10-01 10:00:00' } },
      lastDevice: 'browser:old',
    });
    // The screen's own newer spot stays; the duplicate's older one is not dropped.
    expect(Object.keys(spotsOf(progress, 'plex:2').spots).sort()).toEqual(['browser:new', 'browser:old']);
    expect(spotsOf(progress, 'plex:3').spots).toEqual({ 'browser:old': { playhead: 9, lastPlayed: '2026-09-05 10:00:00' } });
    expect(await service.aliasesOf('browser:old')).toEqual(['browser:old', 'browser:new']);

    const undone = await service.unmerge({ id: 'browser:new' });
    expect(undone.screen).toMatchObject({ id: 'browser:new', name: 'Kitchen tablet again' });
    expect(undone.restoredSpots).toBe(2);
    expect(spotsOf(progress, 'plex:1')).toMatchObject({
      spots: { 'browser:old': { playhead: 5 }, 'browser:new': { playhead: 50 } }, lastDevice: 'browser:new',
    });
    expect(spotsOf(progress, 'plex:3').spots).toEqual({ 'browser:new': { playhead: 9, lastPlayed: '2026-09-05 10:00:00' } });
    expect(await service.resolve('browser:new')).toBe('browser:new');
  });

  it('a play/log write between listing and folding is not lost: the fold runs on the stored record', async () => {
    const progress = progressStore([
      { namespaceId: 'plex/1', progress: { contentId: 'plex:1', playhead: 10, spots: { 'browser:new': { playhead: 50, lastPlayed: '2026-10-02 10:00:00' } }, lastDevice: 'browser:new' } },
    ]);
    const list = progress.listAllProgress.getMockImplementation();
    progress.listAllProgress.mockImplementation(async () => {
      const snapshot = await list();
      // play/log lands right after the list: the screen itself plays on.
      const rec = progress.data.get('plex/1|plex:1');
      rec.progress = { ...rec.progress, playhead: 900, spots: { ...rec.progress.spots, 'browser:old': { playhead: 900, lastPlayed: '2026-10-03 10:00:00' } }, lastDevice: 'browser:old' };
      return snapshot;
    });
    const { service } = build({ progress });
    await service.announce({ id: 'browser:old', name: 'A' });
    await service.announce({ id: 'browser:new', name: 'B' });
    await service.merge({ fromId: 'browser:new', intoId: 'browser:old', confirm: true });
    expect(spotsOf(progress, 'plex:1')).toMatchObject({
      playhead: 900, lastDevice: 'browser:old',
      spots: { 'browser:old': { playhead: 900 }, 'browser:new': { playhead: 50 } },
    });
  });

  it('a spot move failure is logged and the merge still stands', async () => {
    const progress = { listAllProgress: vi.fn(async () => { throw new Error('disk'); }), updateSpots: vi.fn() };
    const { service, logger } = build({ progress });
    await service.announce({ id: 'browser:old', name: 'A' });
    await service.announce({ id: 'browser:new', name: 'B' });
    const result = await service.merge({ fromId: 'browser:new', intoId: 'browser:old', confirm: true });
    expect(result.movedSpots).toBe(0);
    expect(logger.warn).toHaveBeenCalledWith('media.screens.spot_move_failed', expect.objectContaining({ error: 'disk' }));
  });

  it('a fleet screen reporting in often does not rewrite the file each time', async () => {
    const { service, store, advance } = build();
    await service.announce({ id: 'fleet:livingroom-tv' });
    expect(store.save).toHaveBeenCalledTimes(1);
    advance(60_000);
    const again = await service.announce({ id: 'livingroom-tv' });
    expect(store.save).toHaveBeenCalledTimes(1);
    expect(again.lastSeen).toBe(new Date(NOW + 60_000).toISOString());
  });

  it('live signals feed lastSeen/online, and quiet screens fold away', async () => {
    const signals = { read: vi.fn(async () => ({ 'fleet:livingroom-tv': { lastSeen: new Date(NOW - 40 * DAY).toISOString(), online: false } })) };
    const { service } = build({ signals });
    const view = await service.list({});
    expect(view.notSeenLately.map((s) => s.id)).toEqual(['fleet:livingroom-tv']);
  });

  it('nameOf answers the human name for any id, following merges; unknown is null', async () => {
    const { service } = build();
    await service.announce({ id: 'browser:a', name: 'Kitchen tablet' });
    expect(await service.nameOf('browser:a')).toBe('Kitchen tablet');
    expect(await service.nameOf('fleet:livingroom-tv')).toBe('Living Room TV');
    expect(await service.nameOf('livingroom-tv')).toBe('Living Room TV');
    expect(await service.nameOf('browser:zzz')).toBeNull();
  });

  it('givenNameOf answers only a name somebody gave, never one made from the id', async () => {
    const { service } = build();
    await service.announce({ id: 'browser:a', name: 'Kitchen tablet' });
    await service.announce({ id: 'browser:1a2b3c4d', playing: true });
    expect(await service.nameOf('browser:1a2b3c4d')).toBe('Browser 1a2b3c4d');
    expect(await service.givenNameOf('browser:1a2b3c4d')).toBeNull();
    expect(await service.givenNameOf('browser:a')).toBe('Kitchen tablet');
    expect(await service.givenNameOf('livingroom-tv')).toBe('Living Room TV');
    expect(await service.givenNameOf('browser:zzz')).toBeNull();
    expect(await service.givenNameOf(null)).toBeNull();
  });

  it('places answers each screen id with its name, short name and preposition', async () => {
    const store = memoryStore();
    const service = new ScreenRegistryService({
      store,
      configuredScreens: { list: () => [
        { id: 'fleet:office-tv', screenId: 'office-tv', name: 'Office Screen', room: null, type: 'linux-pc', shortName: 'Office', preposition: 'in' },
        { id: 'fleet:den-tv', screenId: 'den-tv', name: 'Den TV', room: null, type: 'shield-tv' },
      ] },
      clock: { now: () => NOW },
      logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
    });
    const places = await service.places();
    expect(places['fleet:office-tv']).toEqual({ id: 'fleet:office-tv', name: 'Office Screen', shortName: 'Office', preposition: 'in' });
    expect(places['fleet:den-tv']).toEqual({ id: 'fleet:den-tv', name: 'Den TV' });
  });

  it('writes are logged', async () => {
    const { service, logger } = build();
    await service.add({ name: 'Garage tablet', room: 'Garage' });
    expect(logger.info).toHaveBeenCalledWith('media.screens.added', expect.objectContaining({ id: 'screen:garage-tablet' }));
  });
});
