import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ListMenuProjector } from '../../../../../__capabilities/content-catalog/server/list-menu-projector.mjs';
import { AgendaLaunchRefCodec } from './AgendaLaunchRefCodec.mjs';
import { AgendaContentAdapter } from './AgendaContentAdapter.mjs';
import { AgendaMenuProjector } from '../application/AgendaMenuProjector.mjs';
import { createSeriesRuntime, seriesPlain, writeOccurrenceFile, writeSeriesFile } from '../testing/seriesRuntime.mjs';

const ids = { householdId: 'home', seriesId: 'midweek' };
const span = { from: '2026-01-07' };
// Meets on Wednesdays (2026-01-07, 01-14, 01-21), Los Angeles time, rollover 03:00.
const seriesFile = ({ items, status, image } = {}) => seriesPlain({
  id: 'midweek',
  title: 'Midweek',
  day: 'wednesday',
  timezone: 'America/Los_Angeles',
  sections: [{ id: 'main', title: '', items: (items ?? defaultItems()).map((item) => item.id) }],
  items: items ?? defaultItems(),
  ...(status ? { status } : {}),
  ...(image ? { image } : {}),
});
/** A song every week; a video picked by hand per date, held when none is picked. */
const defaultItems = () => [
  { id: 'a', title: 'Song', target: 'src:song/1', rule: { kind: 'repeat' }, availability: { span } },
  { id: 'b', title: 'Video', rule: { kind: 'pick', when_empty: 'hold' }, availability: { span } },
];
/** An open date's file choosing `values` (`{itemId: value}`) for that date only. */
const picked = (date, values) => ({
  schema: 'agenda-occurrence/v1', version: 1, id: `midweek/${date}`, origin: 'recurring', status: 'planned',
  itemChanges: Object.fromEntries(Object.entries(values).map(([itemId, value]) => [itemId, { selection: { value, mode: 'once' } }])),
});
/** A closed held date's file: what it showed (`{itemId: [title, value]}`). */
const held = (date, shown) => ({
  schema: 'agenda-occurrence/v1', version: 1, id: `midweek/${date}`, origin: 'recurring', status: 'held',
  launchedAt: `${date}T20:00:00.000Z`,
  closed: { at: `${date}T23:00:00.000Z`, on: date },
  held: {
    heldAt: `${date}T23:00:00.000Z`, heldOn: date, heldLate: false,
    items: Object.entries(shown).map(([itemId, [title, value]]) => ({ itemId, title, ...(value ? { value } : {}) })),
    participants: [],
    played: Object.fromEntries(Object.entries(shown).filter(([, [, value]]) => value).map(([itemId, [, value]]) => [itemId, { value }])),
  },
});
const HELD_JAN_7 = { a: ['Song', 'src:song/1'], b: ['Video', 'src:video/1'] };
const HELD_JAN_14 = { a: ['Song', 'src:song/1'], b: ['Video', 'src:video/2'] };

// Los Angeles is UTC-8 in January.
const WED_JAN_7_EVENING = '2026-01-08T03:00:00Z';
const THU_JAN_8_0200 = '2026-01-08T10:00:00Z';
const THU_JAN_8_0400 = '2026-01-08T12:00:00Z';
const SUN_JAN_11_NOON = '2026-01-11T20:00:00Z';
const THU_JAN_15_NOON = '2026-01-15T20:00:00Z';

let dir;
let now;
let logs;
let infos;
let debugs;
let runtime;
let adapter;
// A test that needs a `next` row's source sets it before the runtime is built (null: the rig's own).
let sequenceSource = null;
const at = (instant) => {
  now = new Date(instant);
};
const list = (address) => adapter.getList(address, { viewer: {}, participantLaunchVersion: 1 });
const titles = (menu) => menu.items.map((item) => item.title);

/** The series file and the dates' picks (the planner's per-date choices). */
function install({ items, status, image } = {}) {
  writeSeriesFile(dir, seriesFile({ items, status, image }));
  writeOccurrenceFile(dir, picked('2026-01-07', { b: 'src:video/1' }));
  writeOccurrenceFile(dir, picked('2026-01-14', { b: 'src:video/2' }));
}
/** Closes the dates passed by `instant`, as the job does: held, with what they showed. */
function holdThrough(instant) {
  if (instant >= THU_JAN_8_0400) writeOccurrenceFile(dir, held('2026-01-07', HELD_JAN_7));
  if (instant >= THU_JAN_15_NOON) writeOccurrenceFile(dir, held('2026-01-14', HELD_JAN_14));
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-'));
  logs = [];
  infos = [];
  debugs = [];
  at(WED_JAN_7_EVENING);
  const clock = () => now;
  const logger = {
    debug: (event, data) => debugs.push({ event, data }),
    info: (event, data) => infos.push({ event, data }),
    warn: (event, data) => logs.push({ event, data }),
    error: (event, data) => logs.push({ event, data }),
  };
  runtime = createSeriesRuntime({ dir, clock, logger, ...(sequenceSource ? { sequenceSource } : {}) });
  const projector = new AgendaMenuProjector({
    listProjector: new ListMenuProjector(),
    codec: new AgendaLaunchRefCodec(),
    resolveTarget: async () => ({ kind: 'content' }),
    logger,
  });
  adapter = new AgendaContentAdapter({
    lists: runtime.lists,
    projector,
    clock,
    logger,
    programs: { store: runtime.store, service: runtime.service },
    resolveHousehold: async () => 'home',
    householdId: 'home',
  });
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); sequenceSource = null; });

describe('a series on screens', () => {
  it('answers its own top level with an empty list, not an error', async () => {
    for (const top of ['', 'agenda:']) expect(await list(top)).toMatchObject({ id: 'agenda:', itemType: 'container', items: [] });
  });

  it('offers tonight on the meeting evening, computed on read with nothing written', async () => {
    install();
    const menu = await list('agenda:midweek');
    expect(menu.title).toBe('Midweek · Tonight');
    expect(menu.preview).toBe(false);
    expect(menu.notice).toBeUndefined();
    expect(menu.pendingList).toBeUndefined();
    expect(titles(menu)).toEqual(['Song', 'Video']);
    expect(existsSync(path.join(dir, 'agendas', 'series'))).toBe(false);
    expect((await list('agenda:midweek/current')).title).toBe('Midweek · Tonight');
    expect(adapter.getCapabilities()).toEqual(['listable']);
  });

  it('keeps tonight until the rollover the next morning, then moves to the coming meeting', async () => {
    install();
    at(THU_JAN_8_0200);
    expect((await list('agenda:midweek')).title).toBe('Midweek · Tonight');
    at(THU_JAN_8_0400);
    holdThrough(THU_JAN_8_0400);
    expect((await list('agenda:midweek')).title).toBe('Midweek · Wed Jan 14');
  });

  it('offers the coming meeting mid-week, startable', async () => {
    install();
    at(SUN_JAN_11_NOON);
    holdThrough(SUN_JAN_11_NOON);
    const menu = await list('agenda:midweek');
    expect(menu.title).toBe('Midweek · Wed Jan 14');
    expect(menu.preview).toBe(false);
  });

  it('notes a skipped meeting and offers the one after it', async () => {
    install();
    writeOccurrenceFile(dir, { schema: 'agenda-occurrence/v1', version: 1, id: 'midweek/2026-01-14', origin: 'recurring', status: 'skipped' });
    at(SUN_JAN_11_NOON);
    holdThrough(SUN_JAN_11_NOON);
    const menu = await list('agenda:midweek');
    expect(menu.title).toBe('Midweek · Wed Jan 21');
    expect(menu.notice).toBe('No Midweek on Wed Jan 14. Next: Wed Jan 21.');
  });

  it('serves the newest readable list with a notice while the current list cannot be had', async () => {
    install();
    at(SUN_JAN_11_NOON);
    holdThrough(SUN_JAN_11_NOON);
    const read = runtime.lists.read.bind(runtime.lists);
    runtime.lists.read = async (request) => {
      if (request.date === '2026-01-14') throw Object.assign(new Error('disk full'), { code: 'EIO' });
      return read(request);
    };
    const menu = await list('agenda:midweek');
    expect(menu.notice).toBe("Showing Wed Jan 7's list");
    expect(menu.title).toBe('Midweek · Wed Jan 7');
    expect(titles(menu)).toEqual(['Song', 'Video']);
    expect(menu.items.every((item) => !item.disabled)).toBe(true);
    const fallback = logs.find((entry) => entry.event === 'agenda.occurrence.fallback');
    expect(fallback.data).toEqual({ seriesId: 'midweek', date: '2026-01-14', code: null, reason: 'missing' });
    const served = infos.find((entry) => entry.event === 'agenda.occurrence.fallback_served');
    expect(served.data).toMatchObject({ seriesId: 'midweek', served: '2026-01-07' });
    expect((await list('agenda:midweek')).notice).toBe("Showing Wed Jan 7's list");
    // A screen asking again (it polls) is not a new problem: warned once per meeting, then debug.
    expect(logs.filter((entry) => entry.event === 'agenda.occurrence.fallback')).toHaveLength(1);
    expect(debugs.filter((entry) => entry.event === 'agenda.occurrence.fallback').map((entry) => entry.data))
      .toEqual([{ seriesId: 'midweek', date: '2026-01-14', code: null, reason: 'missing' }]);
  });

  it('answers a retired plan id with a notice and the way to past weeks', async () => {
    install();
    at(SUN_JAN_11_NOON);
    holdThrough(SUN_JAN_11_NOON);
    const menu = await list('agenda:midweek/plans/ap-old');
    expect(menu.notice).toMatch(/^No list/);
    expect(menu.items.map((item) => item.id)).toEqual(['agenda:midweek/weeks']);
  });

  it('shows a future meeting as a preview', async () => {
    install();
    const menu = await list('agenda:midweek/plans/occ-2026-01-14');
    expect(menu.preview).toBe(true);
    expect(menu.title).toBe('Midweek · Wed Jan 14 (Preview)');
    expect(menu.notice).toMatch(/Preview only/);
    expect(menu.items.every((item) => item.disabled)).toBe(true);
  });

  it('reads an occurrence by its content id, and by the spelling links used before (Phase 8)', async () => {
    install();
    const canonical = await list('agenda:midweek/2026-01-14');
    expect(canonical.id).toBe('agenda:midweek/2026-01-14');
    expect(canonical.title).toBe('Midweek · Wed Jan 14 (Preview)');
    const old = await list('agenda:midweek/plans/occ-2026-01-14');
    expect(old.id).toBe(canonical.id);
    expect(titles(old)).toEqual(titles(canonical));
    // Without the prefix, as the list route passes it.
    expect((await list('midweek/2026-01-14')).id).toBe(canonical.id);
    // A date that is no meeting, and a further meeting of a day that does not exist, answer a notice, not a crash.
    expect((await list('agenda:midweek/2026-03-05')).notice).toMatch(/No list/);
    expect((await list('agenda:midweek/2026-01-14-1')).notice).toMatch(/No list/);
  });

  it('lists past weeks by meeting date, newest first, opening as previews', async () => {
    install();
    at(THU_JAN_15_NOON);
    holdThrough(THU_JAN_15_NOON);
    const weeks = await list('agenda:midweek/weeks');
    expect(weeks.title).toBe('Midweek — Past weeks');
    expect(titles(weeks)).toEqual(['Wed Jan 14', 'Wed Jan 7']);
    expect(weeks.items.map((item) => item.id)).toEqual(['agenda:midweek/2026-01-14', 'agenda:midweek/2026-01-07']);
    const past = await list(weeks.items[1].id);
    expect(past.preview).toBe(true);
    expect(past.title).toBe('Midweek · Wed Jan 7 (Preview)');
  });

  it('leaves out of the menu a row with nothing to play, and still starts', async () => {
    install({ items: [...defaultItems(), { id: 'c', title: 'Unpicked', rule: { kind: 'pick', when_empty: 'hold' }, availability: { span } }] });
    const menu = await list('agenda:midweek');
    expect(menu.title).toBe('Midweek · Tonight');
    expect(titles(menu)).toEqual(['Song', 'Video']);
    const computed = await runtime.lists.read({ ...ids, date: '2026-01-07' });
    const rowIds = computed.document.list.sections[0].items.map((item) => item.uid);
    expect(rowIds).toEqual(['a', 'b', 'c']);
    await list('agenda:midweek');
    const notes = infos.filter((entry) => entry.event === 'agenda.occurrence.rows_left_out');
    expect(notes).toHaveLength(1);
    expect(notes[0].data).toMatchObject({ seriesId: 'midweek', date: '2026-01-07', rowIds: ['c'] });
  });

  describe('with a `next` row whose source is down', () => {
    beforeEach(() => {
      sequenceSource = { sequence: async () => { throw Object.assign(new Error('down'), { code: 'EHOSTUNREACH' }); } };
    });

    it('shows the row, not playable, instead of leaving it out', async () => {
      // The outer beforeEach built the runtime before this one set the source: build them again.
      const clock = () => now;
      const logger = { debug() {}, info: (event, data) => infos.push({ event, data }), warn: (event, data) => logs.push({ event, data }), error: (event, data) => logs.push({ event, data }) };
      runtime = createSeriesRuntime({ dir, clock, logger, sequenceSource });
      adapter = new AgendaContentAdapter({
        lists: runtime.lists, clock, logger, programs: { store: runtime.store, service: runtime.service }, resolveHousehold: async () => 'home', householdId: 'home',
        projector: new AgendaMenuProjector({ listProjector: new ListMenuProjector(), codec: new AgendaLaunchRefCodec(), resolveTarget: async () => ({ kind: 'content' }), logger }),
      });
      install({ items: [...defaultItems(), { id: 'c', title: 'Episodes', rule: { kind: 'next', within: 'container:1' }, availability: { span } }] });
      const menu = await list('agenda:midweek');
      expect(titles(menu)).toEqual(['Song', 'Video', 'Episodes']);
      expect(menu.items[2].disabled).toBe(true);
      expect(infos.filter((entry) => entry.event === 'agenda.occurrence.rows_left_out')).toEqual([]);
      expect(logs.map((entry) => entry.event)).toContain('agenda.program.sequence_unavailable');
    });
  });

  /** Items that play only on Jan 7 and are off on every other date. */
  const onlyOnJan7 = () => [
    { id: 'a', title: 'Song', rule: { kind: 'pick', when_empty: 'off' }, availability: { span } },
    { id: 'b', title: 'Video', rule: { kind: 'pick', when_empty: 'off' }, availability: { span } },
  ];

  it('falls back to an earlier list when nothing of tonight\'s can be shown', async () => {
    install({ items: onlyOnJan7() });
    writeOccurrenceFile(dir, picked('2026-01-07', { a: 'src:song/1', b: 'src:video/1' }));
    writeOccurrenceFile(dir, { schema: 'agenda-occurrence/v1', version: 1, id: 'midweek/2026-01-14', origin: 'recurring', status: 'planned' });
    at(SUN_JAN_11_NOON);
    holdThrough(SUN_JAN_11_NOON);
    const menu = await list('agenda:midweek');
    expect(menu.notice).toBe("Showing Wed Jan 7's list");
    expect(titles(menu)).toEqual(['Song', 'Video']);
  });

  it('ends on a menu with past weeks when no list can be shown at all', async () => {
    install({ items: onlyOnJan7() });
    writeOccurrenceFile(dir, { schema: 'agenda-occurrence/v1', version: 1, id: 'midweek/2026-01-07', origin: 'recurring', status: 'planned' });
    writeOccurrenceFile(dir, { schema: 'agenda-occurrence/v1', version: 1, id: 'midweek/2026-01-14', origin: 'recurring', status: 'planned' });
    at(SUN_JAN_11_NOON);
    const menu = await list('agenda:midweek');
    expect(menu.notice).toBe('No list is available.');
    expect(menu.unreadable).toBeUndefined();
    expect(menu.items.map((item) => item.id)).toEqual(['agenda:midweek/weeks']);
  });

  it('ends on a menu with past weeks when reading the lists fails', async () => {
    install();
    const denied = async () => {
      throw Object.assign(new Error('EACCES: /secret/path'), { code: 'EACCES' });
    };
    runtime.lists.read = denied;
    runtime.lists.listOccurrences = denied;
    runtime.lists.heldDates = denied;
    const current = await list('agenda:midweek');
    expect(current).toMatchObject({ notice: 'No list is available.', unreadable: true });
    expect(current.items.map((item) => item.id)).toEqual(['agenda:midweek/weeks']);
    const weeks = await list('agenda:midweek/weeks');
    expect(weeks.notice).toBe('No list is available.');
    const byId = await list('agenda:midweek/plans/occ-2026-01-14');
    expect(byId.notice).toBe('No list for Wed Jan 14.');
    expect(byId.items.map((item) => item.id)).toEqual(['agenda:midweek/weeks']);
    const logged = JSON.stringify(logs);
    expect(logged).not.toContain('/secret/path');
    expect(logs.find((entry) => entry.event === 'agenda.occurrence.fallback_failed').data.code).toBe('EACCES');
  });

  it('keeps past weeks reachable on an archived series', async () => {
    install({ status: 'archived' });
    at(THU_JAN_15_NOON);
    holdThrough(THU_JAN_15_NOON);
    expect((await list('agenda:midweek')).notice).toBe('This series is archived.');
    const weeks = await list('agenda:midweek/weeks');
    expect(titles(weeks)).toEqual(['Wed Jan 14', 'Wed Jan 7']);
    expect((await list(weeks.items[1].id)).preview).toBe(true);
  });

  it('serves a notice with past weeks when the series file is broken by hand', async () => {
    install();
    at(THU_JAN_15_NOON);
    holdThrough(THU_JAN_15_NOON);
    writeFileSync(path.join(dir, 'agendas', 'midweek.yml'), 'recurrence: [');
    const menu = await list('agenda:midweek');
    expect(menu).toMatchObject({ notice: "This list can't be read right now.", unreadable: true });
    expect(menu.items.map((item) => item.id)).toEqual(['agenda:midweek/weeks']);
    const warning = logs.find((entry) => entry.event === 'agenda.series.unreadable');
    expect(warning.data).toEqual({ seriesId: 'midweek', code: 'invalid_document' });
    expect(titles(await list('agenda:midweek/weeks'))).toEqual(['Wed Jan 14', 'Wed Jan 7']);
  });


  it('serves a stand-in list when tonight\'s date file is broken by hand; the rest of the series still reads', async () => {
    install();
    writeFileSync(path.join(dir, 'agendas', 'midweek', '20260107.yml'), 'status: [');
    const menu = await list('agenda:midweek');
    expect(menu.notice).toMatch(/^Showing .*'s list/);
    expect(logs.find((entry) => entry.event === 'agenda.occurrence.unreadable').data).toMatchObject({ seriesId: 'midweek', code: 'invalid_document' });
    expect(logs.filter((entry) => entry.event === 'agenda.occurrence.unreadable_record').map((entry) => entry.data.path)).toEqual(['midweek/20260107.yml']);
  });

  it('still refuses a viewer without authority, and an invalid address', async () => {
    install();
    adapter.resolveHousehold = async () => {
      throw Object.assign(new Error('Agenda authority required'), { code: 'authorization_denied' });
    };
    await expect(list('agenda:midweek')).rejects.toMatchObject({ code: 'authorization_denied' });
    await expect(list('agenda:midweek/nowhere')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('the series picture', () => {
  it('is the picture of every list of the series', async () => {
    install({ image: '/media/img/lists/series-art.jpg' });
    expect((await list('agenda:midweek')).thumbnail).toBe('/media/img/lists/series-art.jpg');
    expect((await list('agenda:midweek/current')).thumbnail).toBe('/media/img/lists/series-art.jpg');
  });

  it('answers a menu tile asking for it, without a viewer', async () => {
    install({ image: '/media/img/lists/series-art.jpg' });
    expect(await adapter.getThumbnailUrl('midweek')).toBe('/media/img/lists/series-art.jpg');
    expect(await adapter.getThumbnailUrl('midweek/current')).toBe('/media/img/lists/series-art.jpg');
    expect(await adapter.getThumbnailUrl('nowhere')).toBeNull();
  });

  it('is absent when the series has none', async () => {
    install();
    expect((await list('agenda:midweek')).thumbnail).toBeUndefined();
    expect(await adapter.getThumbnailUrl('midweek')).toBeNull();
  });
});
