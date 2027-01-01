import { describe, expect, it } from 'vitest';
import { GATHERING_LIMITS, Gathering, isGatheringRecord } from './Gathering.mjs';
import { mayChange } from './mayChange.mjs';

const ids = () => { let next = 0; return () => `id-${next += 1}`; };
const begun = () => ({ gathering: new Gathering({ id: 'g', openedAt: 1000 }), newId: ids() });
const comes = (gathering, asked, newId, at = 1000) => gathering.join({ from: 'home', ...asked }, newId, at);

describe('who comes in', () => {
  it('joining again from one page leaves one visit', () => {
    const { gathering, newId } = begun();
    const first = comes(gathering, { attendee: { person: 'alex' }, screen: { id: 'page-1' } }, newId);
    const again = comes(gathering, { attendee: { person: 'alex' }, screen: { id: 'page-1' } }, newId);
    expect(gathering.visits).toEqual([again]);
    expect(again.id).not.toBe(first.id);
    expect(gathering.attendees).toHaveLength(1);
    comes(gathering, { attendee: { person: 'alex' }, screen: { id: 'page-2' } }, newId);
    expect(gathering.visits).toHaveLength(2);
    expect(gathering.attendees).toHaveLength(1);
  });

  it('keeps a visitor who comes back by the id they were given', () => {
    const { gathering, newId } = begun();
    const { attendeeId } = comes(gathering, { attendee: { name: ' Robin ' }, screen: { id: 'page-1' } }, newId);
    comes(gathering, { attendee: { id: attendeeId }, screen: { id: 'page-1' } }, newId);
    expect(gathering.attendees).toEqual([{ id: attendeeId, person: null, name: 'Robin', visitor: true, from: 'home' }]);
  });

  it('takes a shared screen with nobody on it', () => {
    const { gathering, newId } = begun();
    expect(comes(gathering, { screen: { id: 'tv', shared: true } }, newId)).toMatchObject({ attendeeId: null, shared: true });
    expect(gathering.attendees).toEqual([]);
  });

  it('refuses somebody from outside who says they are a person here from home, and changes nothing', () => {
    const { gathering, newId } = begun();
    const { attendeeId } = comes(gathering, { attendee: { person: 'alex' }, screen: { id: 'page-1' } }, newId);
    const before = JSON.stringify([gathering.attendees, gathering.visits]);
    for (const claim of [{ person: 'alex' }, { id: attendeeId }]) {
      expect(() => comes(gathering, { attendee: claim, screen: { id: 'far' }, from: 'outside' }, newId)).toThrow(expect.objectContaining({ code: 'already_here', kind: 'conflict' }));
    }
    expect(JSON.stringify([gathering.attendees, gathering.visits])).toBe(before);
  });

  it('lets somebody at home take the place of that person from outside, whose screens are then out', () => {
    const { gathering, newId } = begun();
    const far = comes(gathering, { attendee: { person: 'alex' }, screen: { id: 'far' }, from: 'outside' }, newId);
    const near = comes(gathering, { attendee: { person: 'alex' }, screen: { id: 'page-1' } }, newId);
    expect(near.attendeeId).toBe(far.attendeeId);
    expect(gathering.attendees).toMatchObject([{ person: 'alex', from: 'home' }]);
    expect(gathering.visits).toEqual([near]);
  });

  it('keeps a screen at home when a page outside uses its id', () => {
    const { gathering, newId } = begun();
    const near = comes(gathering, { screen: { id: 'tv', shared: true } }, newId);
    const far = comes(gathering, { attendee: { name: 'Sam' }, screen: { id: 'tv' }, from: 'outside' }, newId);
    expect(gathering.visits).toEqual([near, far]);
  });

  it('shows a request from outside no visit from home', () => {
    const { gathering, newId } = begun();
    const near = comes(gathering, { attendee: { person: 'alex' }, screen: { id: 'page-1' } }, newId);
    const far = comes(gathering, { attendee: { name: 'Sam' }, screen: { id: 'far' }, from: 'outside' }, newId);
    expect(() => gathering.visit(near.id, 'outside')).toThrow(expect.objectContaining({ code: 'no_such_visit' }));
    expect(gathering.visit(far.id, 'outside')).toBe(far);
    expect(gathering.visit(far.id, 'home')).toBe(far);
    expect(() => gathering.visit(far.id)).toThrow(TypeError);
  });

  it.each([
    [{ attendee: {}, screen: { id: 'p' } }, 'name_required'],
    [{ attendee: { person: 'alex', visitor: true }, screen: { id: 'p' } }, 'invalid_attendee'],
    [{ attendee: { name: 'Robin', visitor: false }, screen: { id: 'p' } }, 'invalid_attendee'],
    [{ attendee: { person: 'visitor-1' }, screen: { id: 'p' } }, 'invalid_attendee'],
    [{ attendee: { name: 5 }, screen: { id: 'p' } }, 'invalid_attendee'],
    [{ attendee: { person: 'a/b' }, screen: { id: 'p' } }, 'invalid_attendee'],
    [{ attendee: { id: 'nobody' }, screen: { id: 'p' } }, 'no_such_attendee'],
    [{ attendee: 'alex', screen: { id: 'p' } }, 'invalid_attendee'],
    [{ screen: { id: 'p', shared: 'yes' } }, 'screen_required'],
    [{ screen: {} }, 'screen_required'],
    [{}, 'screen_required'],
  ])('refuses %j', (asked, code) => {
    const { gathering, newId } = begun();
    expect(() => comes(gathering, asked, newId)).toThrow(expect.objectContaining({ code }));
    expect([gathering.attendees, gathering.visits]).toEqual([[], []]);
  });
});

it('everybody at home may change everything, and nobody elsewhere anything', () => {
  for (const what of ['open-activity', 'take-part', 'end', 'act']) {
    expect(mayChange({ from: 'home' }, { what })).toBe(true);
    expect(mayChange({ id: 'a1', from: 'home' }, { what })).toBe(true);
    expect(mayChange({ from: 'outside' }, { what })).toBe(false);
  }
});

describe('how many', () => {
  const { visits: MAX_VISITS, attendees: MAX_ATTENDEES, staleMs } = GATHERING_LIMITS;
  const tv = (on, name, at, from = 'home') => comes(on.gathering, { attendee: from === 'home' ? null : { name }, screen: { id: name }, from }, on.newId, at);

  it('has room for so many screens, and drops the ones nobody uses any more before it refuses', () => {
    const on = begun();
    for (let i = 0; i < MAX_VISITS; i += 1) tv(on, `tv-${i}`, 1000);
    expect(() => tv(on, 'one-more', 1000)).toThrow(expect.objectContaining({ code: 'gathering_full', kind: 'conflict' }));
    expect(on.gathering.visits).toHaveLength(MAX_VISITS);
    tv(on, 'tv-0', 1000);
    expect(on.gathering.visits).toHaveLength(MAX_VISITS);
    on.gathering.visits[0].usedAt = 1000 + staleMs;
    tv(on, 'one-more', 1000 + staleMs);
    expect(on.gathering.visits).toHaveLength(2);
  });

  it('has room for so many people, and drops who left, but nobody who has a part', () => {
    const on = begun();
    for (let i = 0; i < MAX_ATTENDEES; i += 1) comes(on.gathering, { attendee: { name: `p${i}` }, screen: { id: `s${i}` } }, on.newId, 1000);
    const late = at => comes(on.gathering, { attendee: { name: 'late' }, screen: { id: 'late' } }, on.newId, at);
    expect(() => late(1000)).toThrow(expect.objectContaining({ code: 'gathering_full' }));
    on.gathering.give(on.gathering.add({ id: 'act', kind: 'made-up' }), 'actor', on.gathering.attendees[0].id);
    late(1000 + staleMs);
    expect(on.gathering.attendees.map(({ name }) => name)).toEqual(['p0', 'late']);
  });

  it('never lets people outside keep somebody at home out', () => {
    const on = begun();
    for (let i = 0; i < MAX_ATTENDEES; i += 1) tv(on, `far-${i}`, 1000, 'outside');
    expect(() => tv(on, 'far-more', 1000, 'outside')).toThrow(expect.objectContaining({ code: 'gathering_full' }));
    comes(on.gathering, { attendee: { person: 'alex' }, screen: { id: 'page' } }, on.newId, 1000);
    expect(on.gathering.attendees).toHaveLength(MAX_ATTENDEES);
    expect(on.gathering.attendees.at(-1)).toMatchObject({ person: 'alex', from: 'home' });
  });
});

describe('who is ready', () => {
  const on = () => {
    const { gathering, newId } = begun();
    const tab = (id, at = 1000) => comes(gathering, { attendee: { person: 'alex' }, screen: { id } }, newId, at);
    const ready = (at = 1000) => gathering.isReady(gathering.attendees[0].id, at);
    return { gathering, tab, ready };
  };

  it('a person is ready or not as the screen of theirs that said so last', () => {
    const { gathering, tab, ready } = on();
    const [first, second] = [tab('tab-1'), tab('tab-2')];
    expect(ready()).toBe(true);
    gathering.say(first, false);
    expect(ready()).toBe(false);
    gathering.say(second, true);
    expect(ready()).toBe(true);
    gathering.say(first, false);
    expect(ready()).toBe(false);
  });

  it('joining does not change it, on another screen or again on the same one', () => {
    const { gathering, tab, ready } = on();
    const [first, second] = [tab('tab-1'), tab('tab-2')];
    gathering.say(first, false);
    tab('tab-3');
    expect(ready()).toBe(false);
    tab('tab-1');
    expect(ready()).toBe(false);
    gathering.say(second, true);
    tab('tab-1');
    expect(ready()).toBe(true);
  });

  it('a screen that has not been seen for 30 seconds does not count, until it is seen again', () => {
    const { gathering, tab, ready } = on();
    const [piano, page] = [tab('piano'), tab('page')];
    gathering.say(page, true);
    gathering.say(piano, false);
    expect(ready(30_999)).toBe(false);
    page.usedAt = 31_000;
    expect(ready(31_000)).toBe(true);
    piano.usedAt = 31_000;
    expect(ready(31_000)).toBe(false);
  });
});

describe('a saved gathering', () => {
  const saved = () => {
    const { gathering, newId } = begun();
    const { attendeeId } = comes(gathering, { attendee: { person: 'alex', name: 'Alex' }, screen: { id: 'page-1' } }, newId);
    const activity = gathering.add({ id: 'act', kind: 'made-up' });
    gathering.show(activity);
    gathering.give(activity, 'actor', attendeeId);
    return gathering.toRecord(() => ({ any: 'thing' }));
  };

  it('has the agreed shape and comes back the same', () => {
    const record = saved();
    expect(record).toEqual({
      version: 1, id: 'g', state: 'open', number: 0,
      openedAt: '1970-01-01T00:00:01.000Z', lastInputAt: '1970-01-01T00:00:01.000Z',
      attendees: [{ id: 'id-1', person: 'alex', name: 'Alex', visitor: false, from: 'home' }],
      visits: [{ id: 'id-2', attendeeId: 'id-1', screenId: 'page-1', shared: false }],
      activities: [{ id: 'act', kind: 'made-up', state: 'open', since: 1,
        holders: [{ part: 'actor', attendeeId: 'id-1', creditId: 'id-1' }], saved: { any: 'thing' } }],
      program: null,
    });
    expect(isGatheringRecord(record)).toBe(true);
    expect(Gathering.fromRecord(record, 1000).toRecord(() => ({ any: 'thing' }))).toEqual(record);
  });

  it.each([
    ['an attendee without an id', record => { delete record.attendees[0].id; record.visits = []; record.activities = []; }],
    ['another version', record => { record.version = 2; }],
    ['no number', record => { delete record.number; }],
    ['a time that is none', record => { record.openedAt = 'soon'; }],
    ['a visit of nobody', record => { record.visits[0].attendeeId = 'x'; }],
    ['a holder of nobody', record => { record.activities[0].holders[0].attendeeId = 'x'; }],
    ['two with one id', record => { record.attendees.push(record.attendees[0]); }],
    ['two open activities', record => { record.activities.push({ ...record.activities[0], id: 'other' }); }],
    ['an attendee from nowhere', record => { record.attendees[0].from = 'somewhere'; }],
    ['no activities', record => { record.activities = null; }],
  ])('is not one with %s', (_what, change) => {
    const record = saved();
    change(record);
    expect(isGatheringRecord(record)).toBe(false);
  });
});
