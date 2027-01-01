import { beforeEach, describe, expect, it, vi } from 'vitest';
import { gatheringAsHome } from '../../../../tests/_lib/gatheringAsHome.mjs';
import { GatheringService, IDLE_MS } from './GatheringService.mjs';
import { ActivityRefusal, gatheringActivity } from './ports/GatheringActivity.mjs';

const silent = { info() {}, warn() {}, error() {} };

/** Charades, which no app has: an actor sees the clue, and a judge leads. `log` is what the gathering asked of it. */
function charades({ kind = 'charades', log = [] } = {}) {
  const tables = new Map();
  let tell = () => {};
  const activity = gatheringActivity({
    kind,
    parts: [{ id: 'actor', capacity: 1, leads: false, watches: false }, { id: 'judge', capacity: 1, leads: true, watches: false },
      { id: 'audience', capacity: null, leads: false, watches: true }],
    open({ activityId, setup, holders, saved }) {
      if (setup?.refuse) throw new ActivityRefusal('no_cards', 'There are no cards');
      tables.set(activityId, { clue: saved?.clue ?? setup.clue, points: saved?.points ?? 0, waits: false });
      log.push(['open', holders.map(row => [row.part, row.attendee.name, row.credit.name])]);
      return activityId;
    },
    view: ({ ref, part, shared }) => {
      const { clue, points } = tables.get(ref);
      return { points, ...(part === 'actor' && !shared && { clue, screen: { open: 'stage' } }) };
    },
    act({ ref, action }) { if (action.wrong) throw new ActivityRefusal('wrong', 'No'); tables.get(ref).points += 1; tell({ ref, input: true }); },
    assign: ({ part, attendee, credit }) => { log.push(['assign', part, attendee.name, credit.name]); },
    pause(ref) { log.push(['pause', kind]); tables.get(ref).waits = true; },
    resume(ref) { log.push(['resume', kind]); tables.get(ref).waits = false; },
    close(ref) { log.push(['close', kind]); tables.delete(ref); },
    release(ref) { log.push(['release', kind]); tables.delete(ref); },
    save: ref => ({ clue: tables.get(ref).clue, points: tables.get(ref).points }),
    onChange(listener) { tell = listener; },
  });
  return { activity, log, tables, tell: change => tell(change) };
}

function memoryStore(files = new Map()) {
  return { files,
    readAll: () => [...files].map(([id, text]) => ({ id, record: JSON.parse(text) })),
    save: vi.fn(record => { files.set(record.id, JSON.stringify(record)); }),
    remove: id => { files.delete(id); } };
}

function station({ files, log = [], now = { at: 1_000_000 }, logger = silent, store = memoryStore(files) } = {}) {
  const apps = { charades: charades({ log }), lesson: charades({ kind: 'lesson', log }) };
  const announced = [];
  let next = 0;
  const service = new GatheringService({
    activities: Object.values(apps).map(app => app.activity), store, clock: () => now.at, logger,
    announcer: { changed: (...message) => announced.push(message) }, newId: () => `n${next += 1}-${now.at}`,
  });
  return { service: gatheringAsHome(service), raw: service, apps, log, now, store, announced, files: store.files };
}

let on;
beforeEach(() => { on = station(); });

/** Alex at a page, Robin at another, and a TV. */
async function together({ service } = on) {
  const { gathering: { id }, visit: alex } = await service.start({ attendee: { person: 'alex', name: 'Alex' }, screen: { id: 'page-1' } });
  const { visit: robin } = await service.join(id, { attendee: { name: 'Robin' }, screen: { id: 'page-2' } });
  const { visit: tv } = await service.join(id, { screen: { id: 'tv', shared: true } });
  return { id, alex, robin, tv };
}
const openOne = async ({ id, alex }, kind = 'charades', { service } = on) =>
  (await service.openActivity(id, { visit: alex, kind, setup: { clue: 'a windmill' } })).activity.id;

describe('activities', () => {
  it('a made-up activity plugs in without a gathering change', async () => {
    const here = await together();
    const activityId = await openOne(here);
    await on.service.takePart(here.id, { visit: here.alex, activityId, part: 'actor' });
    const view = await on.service.act(here.id, { visit: here.alex, activityId, action: {} });
    expect(view.activity).toEqual({ id: activityId, kind: 'charades', part: 'actor', view: { points: 1, clue: 'a windmill' } });
    expect(on.log).toEqual([['open', []], ['assign', 'actor', 'Alex', 'Alex']]);
  });

  it('opening an activity pauses the one before it', async () => {
    const here = await together();
    const first = await openOne(here);
    const second = await openOne(here, 'lesson');
    expect(on.log).toEqual([['open', []], ['pause', 'charades'], ['open', []]]);
    expect(on.service.viewFor(here.id, here.robin).activities.map(({ id, state }) => [id, state])).toEqual([[first, 'paused'], [second, 'open']]);
  });

  it('closing it resumes the one that waited', async () => {
    const here = await together();
    const first = await openOne(here);
    const second = await openOne(here, 'lesson');
    on.log.length = 0;
    const view = await on.service.closeActivity(here.id, { visit: here.alex, activityId: second });
    expect(on.log).toEqual([['close', 'lesson'], ['resume', 'charades']]);
    expect(view.activities).toMatchObject([{ id: first, state: 'open' }]);
  });

  it('can wait and go on with nothing else open', async () => {
    const here = await together();
    const activityId = await openOne(here);
    expect(await on.service.pauseActivity(here.id, { visit: here.alex, activityId })).toMatchObject({ activity: null, screen: null, activities: [{ state: 'paused' }] });
    await expect(on.service.act(here.id, { visit: here.alex, activityId, action: {} })).rejects.toMatchObject({ code: 'activity_paused' });
    expect(await on.service.resumeActivity(here.id, { visit: here.alex, activityId })).toMatchObject({ activity: { id: activityId } });
  });

  it('goes back to the open one when the next cannot open', async () => {
    const here = await together();
    const activityId = await openOne(here);
    await expect(on.service.openActivity(here.id, { visit: here.alex, kind: 'lesson', setup: { refuse: true } })).rejects.toMatchObject({ code: 'no_cards' });
    await expect(on.service.openActivity(here.id, { visit: here.alex, kind: 'nothing' })).rejects.toMatchObject({ code: 'unknown_activity', kind: 'invalid' });
    expect(on.log.slice(1)).toEqual([['pause', 'charades'], ['resume', 'charades']]);
    expect(on.service.viewFor(here.id, here.alex)).toMatchObject({ activity: { id: activityId }, activities: [{ state: 'open' }] });
  });

  it('opens one after the other when two people ask at once', async () => {
    const here = await together();
    await Promise.all([openOne(here), openOne(here, 'lesson')]);
    expect(on.service.viewFor(here.id, here.alex).activities.map(({ kind, state }) => [kind, state])).toEqual([['charades', 'paused'], ['lesson', 'open']]);
  });
});

describe('who is there', () => {
  const away = (here, visit = here.robin) => on.service.viewFor(here.id, visit).attendees.map(row => [row.name, row.away]);

  it('says that somebody is away when none of their screens was seen for 30 seconds', async () => {
    const here = await together();
    const activityId = await openOne(here);
    await on.service.takePart(here.id, { visit: here.alex, activityId, part: 'actor' });
    on.now.at += 29_999;
    expect(away(here)).toEqual([['Alex', false], ['Robin', false]]);
    on.now.at += 1;
    expect(away(here)).toEqual([['Alex', true], ['Robin', false]]);
    // The seat stays theirs, and they come back to it.
    expect(on.service.viewFor(here.id, here.robin).activities[0].holders).toMatchObject([{ part: 'actor' }]);
    expect(on.service.viewFor(here.id, here.alex).activity.part).toBe('actor');
    expect(away(here)).toEqual([['Alex', false], ['Robin', false]]);
  });

  it('lists the newest gathering first', async () => {
    const first = await together();
    on.now.at += 1000;
    const second = await together();
    expect(on.service.listOpen().map(({ id }) => id)).toEqual([second.id, first.id]);
    const later = station({ files: on.files, now: { at: on.now.at } });
    await later.service.restore();
    expect(later.service.listOpen().map(({ id }) => id)).toEqual([second.id, first.id]);
  });
});

describe('parts', () => {
  it('a view never includes another part\'s secret', async () => {
    const here = await together();
    const activityId = await openOne(here);
    await on.service.takePart(here.id, { visit: here.alex, activityId, part: 'actor' });
    await on.service.takePart(here.id, { visit: here.robin, activityId, part: 'judge' });
    // The actor's own shared screen is a wall everybody can read.
    const { visit: wall } = await on.service.join(here.id, { attendee: { person: 'alex' }, screen: { id: 'wall', shared: true } });
    expect(on.service.viewFor(here.id, here.alex)).toMatchObject({ activity: { view: { clue: 'a windmill' } }, screen: { open: 'stage' } });
    for (const visit of [here.robin, here.tv, wall]) {
      const view = on.service.viewFor(here.id, visit);
      expect(JSON.stringify(view)).not.toContain('windmill');
      expect(view.screen).toBeNull();
      for (const other of [here.alex, here.robin, here.tv, wall]) if (other !== visit) expect(JSON.stringify(view)).not.toContain(other);
    }
  });

  it('gives a part to somebody else here, one part to a person, and no more people than it holds', async () => {
    const here = await together();
    const activityId = await openOne(here);
    const robin = on.service.viewFor(here.id, here.robin).you.attendeeId;
    const take = (visit, rest) => on.service.takePart(here.id, { visit, activityId, ...rest });
    await take(here.tv, { part: 'actor', attendeeId: robin });
    await expect(take(here.alex, { part: 'actor' })).rejects.toMatchObject({ code: 'part_taken', kind: 'conflict' });
    await expect(take(here.tv, { part: 'judge' })).rejects.toMatchObject({ code: 'attendee_required', kind: 'invalid' });
    await expect(take(here.alex, { part: 'king' })).rejects.toMatchObject({ code: 'unknown_part', kind: 'invalid' });
    const view = await take(here.robin, { part: 'judge' });
    expect(view.activities[0].holders).toEqual([{ part: 'judge', attendeeId: robin }]);
  });

  it('only acts for somebody who has a part that acts', async () => {
    const here = await together();
    const activityId = await openOne(here);
    await on.service.takePart(here.id, { visit: here.robin, activityId, part: 'audience' });
    for (const visit of [here.alex, here.robin, here.tv]) {
      await expect(on.service.act(here.id, { visit, activityId, action: {} })).rejects.toMatchObject({ code: 'only_watching' });
    }
  });

  it('lets somebody from outside look and change nothing', async () => {
    const here = await together();
    const from = 'outside';
    const { visit } = await on.raw.join(here.id, { attendee: { name: 'Sam' }, screen: { id: 'far' }, from });
    const activityId = await openOne(here);
    const refused = { code: 'ask_somebody_at_home', kind: 'conflict' };
    await expect(on.raw.openActivity(here.id, { visit, kind: 'charades', setup: {}, from })).rejects.toMatchObject(refused);
    await expect(on.raw.takePart(here.id, { visit, activityId, part: 'actor', from })).rejects.toMatchObject(refused);
    await expect(on.raw.end(here.id, { visit, from })).rejects.toMatchObject(refused);
    await expect(on.raw.start({ attendee: { name: 'Sam' }, screen: { id: 'far' }, from })).rejects.toMatchObject(refused);
    expect(on.raw.viewFor(here.id, visit, { from }).state).toBe('open');
  });

  it('gives each request the rights of the way it came in, for the same person too, and after a restart', async () => {
    const here = await together();
    const activityId = await openOne(here);
    await on.service.takePart(here.id, { visit: here.alex, activityId, part: 'actor' });
    const claim = station => station.raw.join(here.id, { attendee: { person: 'alex' }, screen: { id: 'far' }, from: 'outside' });
    const later = station({ files: on.files });
    for (const each of [on, later]) {
      if (each === later) await later.service.restore();
      // From outside nobody is Alex while Alex is here, and a home page's handle opens nothing.
      await expect(claim(each)).rejects.toMatchObject({ code: 'already_here', kind: 'conflict' });
      expect(() => each.raw.viewFor(here.id, here.alex, { from: 'outside' })).toThrow(expect.objectContaining({ code: 'no_such_visit' }));
      await expect(each.raw.end(here.id, { visit: here.alex, from: 'outside' })).rejects.toMatchObject({ code: 'no_such_visit' });
      // So the page at home keeps what it may do.
      expect(await each.service.act(here.id, { visit: here.alex, activityId, action: {} })).toMatchObject({ activity: { part: 'actor' } });
    }
  });

  it('a page at home takes its person back from a page outside, which then sees nothing of theirs', async () => {
    const here = await together();
    const from = 'outside';
    const { visit: far } = await on.raw.join(here.id, { attendee: { person: 'sam' }, screen: { id: 'far' }, from });
    const activityId = await openOne(here);
    const sam = on.raw.viewFor(here.id, far, { from }).you.attendeeId;
    await on.service.takePart(here.id, { visit: here.tv, activityId, part: 'actor', attendeeId: sam });
    const later = station({ files: on.files });
    await later.service.restore();
    for (const each of [on, later]) {
      await expect(each.raw.end(here.id, { visit: far, from })).rejects.toMatchObject({ code: 'ask_somebody_at_home' });
      const { visit: near } = await each.service.join(here.id, { attendee: { person: 'sam' }, screen: { id: 'near' } });
      expect(each.service.viewFor(here.id, near)).toMatchObject({ screen: { open: 'stage' }, you: { attendeeId: sam } });
      expect(() => each.raw.viewFor(here.id, far, { from })).toThrow(expect.objectContaining({ code: 'no_such_visit' }));
      await expect(each.raw.end(here.id, { visit: far, from })).rejects.toMatchObject({ code: 'no_such_visit' });
      await each.service.seen(here.id, { visit: near, input: true });
    }
  });
});

describe('what the screens are told', () => {
  it('numbers the screen by when its activity came to it, not by every move', async () => {
    const here = await together();
    const activityId = await openOne(here);
    const take = await on.service.takePart(here.id, { visit: here.alex, activityId, part: 'actor' });
    const later = await on.service.act(here.id, { visit: here.alex, activityId, action: {} });
    expect(later.number).toBeGreaterThan(take.number);
    expect(later.screen).toEqual(take.screen);
    const lesson = await openOne(here, 'lesson');
    const back = await on.service.closeActivity(here.id, { visit: here.alex, activityId: lesson });
    expect(back.screen.number).toBeGreaterThan(later.screen.number);
    expect(back.screen.number).toBeLessThanOrEqual(back.number);
  });

  it('the teacher\'s page says the player is not ready', async () => {
    const here = await together();
    const ready = () => on.service.viewFor(here.id, here.robin).attendees.find(row => row.name === 'Alex').ready;
    expect(ready()).toBe(true);
    const before = on.announced.length;
    await on.service.seen(here.id, { visit: here.alex, ready: false });
    await on.service.seen(here.id, { visit: here.alex, ready: false });
    expect(ready()).toBe(false);
    expect(on.announced).toHaveLength(before + 1);
    await on.service.seen(here.id, { visit: here.alex, ready: true });
    expect(ready()).toBe(true);
    await expect(on.service.seen(here.id, { visit: here.alex, ready: 'no' })).rejects.toMatchObject({ code: 'invalid_seen' });
  });

  it('a screen that only says it is there, or comes in, leaves it as the piano said', async () => {
    const here = await together();
    const ready = () => on.service.viewFor(here.id, here.robin).attendees.find(row => row.name === 'Alex').ready;
    await on.service.seen(here.id, { visit: here.alex, ready: false });
    const { visit: phone } = await on.service.join(here.id, { attendee: { person: 'alex' }, screen: { id: 'phone' } });
    await on.service.seen(here.id, { visit: phone, input: true });
    expect(ready()).toBe(false);
    // The piano is read every few seconds while it is there, and then it is not there any more.
    on.now.at += 29_999;
    on.service.viewFor(here.id, here.alex);
    on.now.at += 29_999;
    expect(ready()).toBe(false);
    on.now.at += 1;
    expect(ready()).toBe(true);
  });

  it('announces the id and the number of each change and nothing else, and keeps going when nobody can hear', async () => {
    const here = await together();
    const { number } = on.service.viewFor(here.id, here.alex);
    expect(on.announced.at(-1)).toEqual([here.id, number]);
    on.announced.push = () => { throw new Error('bus down'); };
    await openOne(here);
  });

  it('counts people and never names them', async () => {
    const here = await together();
    expect(on.service.listOpen()).toEqual([{ id: here.id, lastInputAt: new Date(on.now.at).toISOString(), callLive: false, people: 2 }]);
  });
});

describe('the end', () => {
  it('closes what is open and what waits, forgets the file and tells everybody', async () => {
    const here = await together();
    await openOne(here);
    await openOne(here, 'lesson');
    on.log.length = 0;
    const over = await on.service.end(here.id, { visit: here.alex });
    expect(over).toMatchObject({ id: here.id, state: 'ended' });
    expect(on.log).toEqual([['close', 'charades'], ['close', 'lesson']]);
    expect(on.files.size).toBe(0);
    expect(on.announced.at(-1)).toEqual([here.id, over.number]);
    expect(() => on.service.viewFor(here.id, here.alex)).toThrow(expect.objectContaining({ code: 'no_such_gathering', kind: 'missing' }));
  });

  it('an open tab with no input does not keep a gathering alive', async () => {
    const here = await together();
    on.now.at += IDLE_MS - 1;
    await on.service.seen(here.id, { visit: here.robin });
    await on.service.seen(here.id, { visit: here.robin, input: false, ready: true });
    await on.service.join(here.id, { attendee: { person: 'alex' }, screen: { id: 'page-1' } });
    await on.service.sweep();
    expect(on.service.listOpen()).toHaveLength(1);
    on.now.at += 1;
    await on.service.sweep();
    expect(on.service.listOpen()).toEqual([]);
  });

  it('a page outside neither keeps a gathering alive nor says who is ready', async () => {
    const here = await together();
    const { visit } = await on.raw.join(here.id, { attendee: { name: 'Sam' }, screen: { id: 'far' }, from: 'outside' });
    const [open] = on.service.listOpen();
    const announced = on.announced.length;
    on.now.at += IDLE_MS - 1;
    const view = await on.raw.seen(here.id, { visit, input: true, ready: false, from: 'outside' });
    expect(view.attendees.find(({ name }) => name === 'Sam').ready).toBe(true);
    expect(on.service.listOpen()).toEqual([open]);
    expect(on.announced).toHaveLength(announced);
    on.now.at += 1;
    await on.service.sweep();
    expect(on.service.listOpen()).toEqual([]);
  });

  it.each(['the delete', 'the delete and then the sweep\'s'])('an ended gathering stays ended when %s fails', async (_which) => {
    const here = await together();
    await openOne(here);
    const { remove } = on.store;
    on.store.remove = () => { throw Object.assign(new Error('no'), { code: 'EACCES' }); };
    await on.service.end(here.id, { visit: here.alex });
    if (_which !== 'the delete') await on.service.sweep();
    expect(JSON.parse(on.files.get(here.id))).toMatchObject({ state: 'ended', activities: [] });
    const later = station({ files: on.files });
    await later.service.restore();
    expect(later.service.listOpen()).toEqual([]);
    expect(later.log).toEqual([]);
    expect(later.files.size).toBe(0);
    // The one that is running tries again by itself.
    on.files.set(here.id, 'left');
    on.store.remove = remove;
    await on.service.sweep();
    expect(on.files.size).toBe(0);
  });

  it('input or a move keeps it for four hours more', async () => {
    const here = await together();
    const activityId = await openOne(here);
    on.now.at += IDLE_MS - 1;
    await on.service.seen(here.id, { visit: here.robin, input: true });
    on.now.at += IDLE_MS - 1;
    on.apps.charades.tell({ ref: activityId, input: true });
    on.now.at += IDLE_MS - 1;
    await on.service.sweep();
    expect(on.service.listOpen()).toHaveLength(1);
    on.apps.charades.tell({ ref: activityId });
    on.now.at += 1;
    await on.service.sweep();
    expect(on.service.listOpen()).toEqual([]);
  });
});

describe('a restart', () => {
  it('a restart restores people, parts and the waiting game', async () => {
    const here = await together();
    const activityId = await openOne(here);
    await on.service.takePart(here.id, { visit: here.alex, activityId, part: 'actor' });
    await on.service.act(here.id, { visit: here.alex, activityId, action: {} });
    await openOne(here, 'lesson');
    const before = on.service.viewFor(here.id, here.robin);
    const later = station({ files: on.files });
    await later.service.restore();
    expect(later.log).toEqual([['open', [['actor', 'Alex', 'Alex']]], ['pause', 'charades'], ['open', []], ['resume', 'lesson']]);
    const after = later.service.viewFor(here.id, here.robin);
    expect(after).toEqual({ ...before, number: before.number + 1 });
    const back = await later.service.closeActivity(here.id, { visit: here.alex, activityId: after.activity.id });
    expect(back.activity.view).toEqual({ points: 1, clue: 'a windmill' });
  });

  it('saves after every move and change, and input alone now and then', async () => {
    const here = await together();
    const activityId = await openOne(here);
    const saved = () => JSON.parse(on.files.get(here.id));
    on.apps.charades.tables.get(activityId).points = 7;
    on.apps.charades.tell({ ref: activityId, input: true });
    expect(saved().activities[0].saved.points).toBe(7);
    const { length } = on.store.save.mock.calls;
    on.now.at += 1000;
    await on.service.seen(here.id, { visit: here.alex, input: true });
    expect(on.store.save.mock.calls).toHaveLength(length);
    on.now.at += 6 * 60 * 1000;
    await on.service.seen(here.id, { visit: here.alex, input: true });
    expect(saved().lastInputAt).toBe(new Date(on.now.at).toISOString());
  });

  it('one that cannot come back keeps its file, lets go of what it had opened, and the others still come', async () => {
    const good = await together();
    const bad = await together();
    await openOne(good);
    await openOne(bad);
    const record = JSON.parse(on.files.get(bad.id));
    record.activities.push({ ...record.activities[0], id: 'other', kind: 'gone', state: 'paused' });
    const text = JSON.stringify(record);
    const files = new Map([[bad.id, text], [good.id, on.files.get(good.id)]]);
    const error = vi.fn();
    const later = station({ files, logger: { ...silent, error } });
    await later.service.restore();
    expect(later.service.listOpen().map(({ id }) => id)).toEqual([good.id]);
    expect(files.get(bad.id)).toBe(text);
    expect(later.log).toEqual([['open', []], ['resume', 'charades'], ['release', 'charades'], ['open', []], ['resume', 'charades']]);
    expect(error.mock.calls).toEqual([['gathering.restore-failed', { gatheringId: bad.id, code: 'unknown_activity' }]]);
  });

  it('forgets one that nobody had used for four hours, without opening what was in it', async () => {
    const old = await together();
    await openOne(old);
    on.now.at += 1;
    const recent = await together();
    for (const cannotDelete of [false, true]) {
      const store = memoryStore(new Map(on.files));
      if (cannotDelete) store.remove = () => { throw Object.assign(new Error('no'), { code: 'EACCES' }); };
      const later = station({ store, now: { at: on.now.at - 1 + IDLE_MS } });
      await later.service.restore();
      expect(later.service.listOpen().map(({ id }) => id)).toEqual([recent.id]);
      expect(later.log).toEqual([]);
      expect(cannotDelete ? JSON.parse(store.files.get(old.id)) : store.files.has(old.id))
        .toEqual(cannotDelete ? expect.objectContaining({ state: 'ended', activities: [] }) : false);
    }
  });

  it('keeps a damaged file however old it is', async () => {
    const store = { ...memoryStore(), readAll: () => [{ id: 'bad', error: Object.assign(new Error('no'), { code: 'INVALID' }) }], remove: vi.fn() };
    const later = station({ store, now: { at: IDLE_MS * 10 } });
    await later.service.restore();
    expect([store.remove.mock.calls, store.save.mock.calls]).toEqual([[], []]);
  });

  it('starts with nothing when the files cannot be listed, and plays on when they cannot be written', async () => {
    const store = { ...memoryStore(), readAll() { throw Object.assign(new Error('no'), { code: 'EACCES' }); }, save() { throw new Error('full: Alex'); } };
    const error = vi.fn();
    const broken = station({ store, logger: { ...silent, error } });
    await broken.service.restore();
    const here = await together(broken);
    await openOne(here, 'charades', broken);
    expect(JSON.stringify(error.mock.calls)).not.toContain('Alex');
    expect(error).toHaveBeenCalledWith('gathering.save-failed', { gatheringId: here.id, code: 'Error' });
  });
});

it('logs no names', async () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  on = station({ logger });
  const here = await together();
  await openOne(here);
  await on.service.end(here.id, { visit: here.alex });
  expect(logger.info.mock.calls.length).toBeGreaterThan(3);
  expect(JSON.stringify(logger.info.mock.calls)).not.toMatch(/alex|robin/i);
});

it('an activity says what it needs to, or is not one', () => {
  const { activity } = charades();
  expect(() => gatheringActivity({ ...activity, save: undefined })).toThrow('save()');
  expect(() => gatheringActivity({ ...activity, parts: [{ id: 'actor' }] })).toThrow('parts');
  expect(() => gatheringActivity({ ...activity, kind: '' })).toThrow('kind');
});
