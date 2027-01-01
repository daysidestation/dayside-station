import { describe, expect, it } from 'vitest';
import { Gathering, isGatheringRecord } from './Gathering.mjs';
import { mayChange } from './mayChange.mjs';

const ids = () => { let next = 0; return () => `id-${next += 1}`; };
const begun = () => ({ gathering: new Gathering({ id: 'g', openedAt: 1000 }), newId: ids() });
const attendee = (rest) => ({ from: 'home', ...rest });

describe('who comes in', () => {
  it('joining again from one page leaves one visit', () => {
    const { gathering, newId } = begun();
    const first = gathering.join({ attendee: attendee({ person: 'alex' }), screen: { id: 'page-1' } }, newId);
    const again = gathering.join({ attendee: attendee({ person: 'alex' }), screen: { id: 'page-1' } }, newId);
    expect(gathering.visits).toEqual([again]);
    expect(again.id).not.toBe(first.id);
    expect(gathering.attendees).toHaveLength(1);
    gathering.join({ attendee: attendee({ person: 'alex' }), screen: { id: 'page-2' } }, newId);
    expect(gathering.visits).toHaveLength(2);
    expect(gathering.attendees).toHaveLength(1);
  });

  it('keeps a visitor who comes back by the id they were given', () => {
    const { gathering, newId } = begun();
    const { attendeeId } = gathering.join({ attendee: attendee({ name: ' Robin ' }), screen: { id: 'page-1' } }, newId);
    gathering.join({ attendee: attendee({ id: attendeeId }), screen: { id: 'page-1' } }, newId);
    expect(gathering.attendees).toEqual([{ id: attendeeId, person: null, name: 'Robin', visitor: true, from: 'home' }]);
  });

  it('takes a shared screen with nobody on it', () => {
    const { gathering, newId } = begun();
    expect(gathering.join({ screen: { id: 'tv', shared: true } }, newId)).toMatchObject({ attendeeId: null, shared: true });
    expect(gathering.attendees).toEqual([]);
  });

  it.each([
    [{ attendee: attendee({}), screen: { id: 'p' } }, 'name_required'],
    [{ attendee: attendee({ person: 'alex', visitor: true }), screen: { id: 'p' } }, 'invalid_attendee'],
    [{ attendee: attendee({ name: 'Robin', visitor: false }), screen: { id: 'p' } }, 'invalid_attendee'],
    [{ attendee: attendee({ person: 'visitor-1' }), screen: { id: 'p' } }, 'invalid_attendee'],
    [{ attendee: attendee({ name: 5 }), screen: { id: 'p' } }, 'invalid_attendee'],
    [{ attendee: attendee({ person: 'a/b' }), screen: { id: 'p' } }, 'invalid_attendee'],
    [{ attendee: attendee({ id: 'nobody' }), screen: { id: 'p' } }, 'no_such_attendee'],
    [{ attendee: 'alex', screen: { id: 'p' } }, 'invalid_attendee'],
    [{ screen: { id: 'p', shared: 'yes' } }, 'screen_required'],
    [{ screen: {} }, 'screen_required'],
    [{}, 'screen_required'],
  ])('refuses %j', (asked, code) => {
    const { gathering, newId } = begun();
    expect(() => gathering.join(asked, newId)).toThrow(expect.objectContaining({ code }));
    expect([gathering.attendees, gathering.visits]).toEqual([[], []]);
  });
});

it('everybody at home may change everything, and nobody elsewhere anything', () => {
  for (const what of ['open-activity', 'take-part', 'end', 'act']) {
    expect(mayChange({ from: 'home' }, { what })).toBe(true);
    expect(mayChange(null, { what })).toBe(true);
    expect(mayChange({ from: 'outside' }, { what })).toBe(false);
  }
});

describe('a saved gathering', () => {
  const saved = () => {
    const { gathering, newId } = begun();
    const { attendeeId } = gathering.join({ attendee: attendee({ person: 'alex', name: 'Alex' }), screen: { id: 'page-1' } }, newId);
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
    expect(Gathering.fromRecord(record).toRecord(() => ({ any: 'thing' }))).toEqual(record);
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
