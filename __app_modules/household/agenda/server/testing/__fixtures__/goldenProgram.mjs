/** The golden legacy program (Phase 8): every rule kind, cell flag, availability form, presence change and per-date fact. */
const SPAN = { from: '2029-12-01', until: null };

export function goldenSeries() {
  return {
    schema: 'agenda-series/v2', household_id: 'home', series_id: 'series-a', revision: 1, title: 'Series A', status: 'active',
    image: '/media/img/series-a.jpg',
    calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: 'sunday', rollover: '03:00' },
  };
}

export function goldenProgram() {
  return {
    schema: 'agenda-program/v1', household_id: 'home', series_id: 'series-a', revision: 3,
    people: [
      { id: 'user-parent-1', person: { kind: 'user', id: 'parent-1' } },
      { id: 'guest-guest-1', person: { kind: 'guest', id: 'guest-1' }, on: ['2030-01-13'] },
      { id: 'user-child-1', person: { kind: 'user', id: 'child-1' }, away: ['2030-01-20'] },
      { id: 'user-child-2', person: { kind: 'user', id: 'child-2' } },
    ],
    sections: [
      { uid: 'opening', title: 'Opening', rows: ['row-hymn', 'row-spotlight', 'row-review'] },
      { uid: 'middle', rows: ['row-lesson', 'row-game', 'row-song', 'row-extra', 'row-clip', 'row-series'] },
    ],
    rows: {
      'row-hymn': { title: 'Opening Hymn', item: { continuous: false, shuffle: false }, rule: { kind: 'pick', when_empty: 'hold' }, span: SPAN, cells: { '2030-01-06': { input: 'hymn:1' }, '2030-01-20': { input: 'hymn:7', once: true } } },
      'row-spotlight': { title: 'Spotlight', item: { action: 'Open' }, rule: { kind: 'rotate', over: 'people', value: 'app:spotlight/{person.id}' }, span: SPAN },
      'row-review': { title: 'Review', label: 'Weekly', item: { input: 'app:review', action: 'Open', image: '/media/r.png' }, rule: { kind: 'repeat' }, span: SPAN, off: ['2030-01-13'] },
      'row-lesson': { title: 'Lesson', item: { image: '/media/l.jpg' }, rule: { kind: 'pick', when_empty: 'off' }, span: SPAN, cells: { '2030-01-13': { input: 'video:5' } } },
      'row-game': {
        title: 'Game', item: { input: 'app:game/one', action: 'Open' }, rule: { kind: 'repeat' }, span: SPAN,
        setup: { schema: 'agenda-activity-setup/v1', action: 'open', participants: { mode: 'explicit', ids: ['user-child-1', 'user-child-2'] }, consumer: { id: 'item-type-a', version: 1 }, settings: {} },
      },
      'row-song': { title: 'Song', item: { input: 'song:1' }, rule: { kind: 'rotate', values: ['song:1', 'song:2', 'song:3'] }, span: SPAN, cells: { '2030-01-13': { input: 'song:9', carry: true } } },
      'row-extra': { title: 'Child 2', item: { input: 'video:9' }, rule: { kind: 'repeat' }, span: SPAN, off_from: '2030-01-20', cells: { '2030-01-06': { input: 'video:10', carry: true } } },
      'row-series': { title: 'Episode', item: { action: 'Play' }, rule: { kind: 'next', within: 'show:1' }, span: SPAN, cells: { '2030-01-13': { input: 'ep:9', once: true } } },
      'row-clip': { title: 'Clip', item: { input: 'clip:1', continuous: true }, rule: { kind: 'repeat' }, on: ['2030-01-20'] },
    },
    occurrences: {
      '2030-01-27': { skipped: true },
      '2030-02-03': { held_on: '2030-02-04', note: 'Monday this week' },
    },
  };
}
