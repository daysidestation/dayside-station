import { describe, expect, it } from 'vitest';
import { OccurrenceResolver } from './OccurrenceResolver.mjs';
import { evaluateRule } from './selectionRules.mjs';
import { latestPlayed, playedAtClose } from './rotation.mjs';
import { Series } from '../entities/Series.mjs';
import { Occurrence } from '../entities/Occurrence.mjs';
import { HeldRecord } from '../entities/HeldRecord.mjs';
import { OccurrenceId } from '../ids.mjs';
import { LocalDate } from '../value-objects/LocalDate.mjs';
import { SelectionRule } from '../value-objects/SelectionRule.mjs';
import { UNSET } from '../value-objects/ParameterSet.mjs';
import { WEEKDAYS } from '../../../portable/occurrences.mjs';

const DAY = WEEKDAYS[LocalDate.parse('2030-01-06').weekdayIndex()];
const ctx = { opId: 'op-1', today: LocalDate.parse('2030-01-02') };
const id = (date, sequence = 0) => OccurrenceId.of('series-a', date, sequence);

function series(overrides = {}) {
  return Series.fromPlain({
    id: 'series-a',
    title: 'Series A',
    status: 'active',
    recurrence: { timezone: 'UTC', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: DAY }] },
    sections: [{ id: 'opening', title: 'Opening', items: ['item-a', 'item-b'] }, { id: 'closing', title: 'Closing', items: ['item-c', 'item-d'] }],
    items: [
      { id: 'item-a', title: 'Item A', target: 'song:1', rule: { kind: 'rotate', values: ['song:1', 'song:2', 'song:3'] } },
      { id: 'item-b', title: 'Item B', target: 'game:1', itemType: 'item-type-a', defaults: { itemType: 'item-type-a', schemaVersion: 1, item: { rounds: 3, level: 1 }, perParticipant: { 'user:child-1': { mode: 'image' } } } },
      { id: 'item-c', title: 'Item C', target: 'song:9' },
      { id: 'item-d', title: 'Item D', rule: { kind: 'rotate', over: 'people', value: 'turn:{person.id}' } },
    ],
    standing: ['user:parent-1', 'user:child-1', 'user:child-2'],
    ...overrides,
  });
}

const resolve = (input) => OccurrenceResolver.resolve(input);
const itemIds = (resolved) => resolved.items.map((item) => item.itemId);
const item = (resolved, itemId) => resolved.items.find((entry) => entry.itemId === itemId);
const codes = (resolved) => resolved.diagnostics.map((entry) => entry.code);

function hold(occurrence, resolved, previous = {}) {
  occurrence.markLaunched(new Date('2030-01-06T20:00:00Z'));
  const played = playedAtClose({ resolved, previous, outcome: 'held' });
  occurrence.close('held', {
    at: new Date(`${occurrence.id.date}T23:00:00Z`), on: LocalDate.parse(occurrence.id.date),
    snapshot: HeldRecord.from({ heldAt: `${occurrence.id.date}T23:00:00Z`, heldOn: occurrence.id.date, items: [], participants: [], played }),
  });
  return occurrence;
}

describe('selection rule evaluators', () => {
  const people = [{ ref: 'user:parent-1', here: true }, { ref: 'user:child-1', here: false }, { ref: 'user:child-2', here: true }];
  it('repeat shows the carried value, else the item value', () => {
    expect(evaluateRule(SelectionRule.from({ kind: 'repeat' }), { itemValue: 'song:1' })).toEqual({ value: 'song:1', flags: [] });
    expect(evaluateRule(SelectionRule.from({ kind: 'repeat' }), { itemValue: 'song:1', cursor: 'song:4' })).toEqual({ value: 'song:4', flags: [] });
  });
  it('rotate walks its values, and people passing over anyone away', () => {
    const rotate = SelectionRule.from({ kind: 'rotate', values: ['a', 'b', 'c'] });
    expect(evaluateRule(rotate, {}).value).toBe('a');
    expect(evaluateRule(rotate, { cursor: 'c' }).value).toBe('a');
    const turns = SelectionRule.from({ kind: 'rotate', over: 'people', value: 'turn:{person.id}' });
    expect(evaluateRule(turns, { cursor: 'turn:parent-1', people }).value).toBe('turn:child-2');
  });
  it('next walks the container and holds at the end', () => {
    const next = SelectionRule.from({ kind: 'next', within: 'container:1' });
    expect(evaluateRule(next, { sequence: ['x', 'y'] }).value).toBe('x');
    expect(evaluateRule(next, { cursor: 'x', sequence: ['x', 'y'] }).value).toBe('y');
    expect(evaluateRule(next, { cursor: 'y', sequence: ['x', 'y'] })).toEqual({ value: 'y', flags: ['sequence_finished'] });
  });
  it('pick holds the last value or leaves the item off', () => {
    expect(evaluateRule(SelectionRule.from({ kind: 'pick', when_empty: 'hold' }), { cursor: 'q' })).toEqual({ value: 'q', flags: ['not_picked'] });
    expect(evaluateRule(SelectionRule.from({ kind: 'pick', when_empty: 'off' }), { cursor: 'q' })).toEqual({ off: true });
  });
});

describe('OccurrenceResolver: contents of one meeting', () => {
  it('a missing date resolves to the series as it stands', () => {
    const resolved = resolve({ series: series(), occurrence: Occurrence.planned(id('2030-01-06')) });
    expect(itemIds(resolved)).toEqual(['item-a', 'item-b', 'item-c', 'item-d']);
    expect(item(resolved, 'item-a')).toMatchObject({ target: 'song:1', source: 'rule', state: 'on', scope: 'series' });
    expect(resolved.participants.map((entry) => entry.ref)).toEqual(['user:parent-1', 'user:child-1', 'user:child-2']);
    expect(resolved.diagnostics).toEqual([]);
  });

  it('adds items of two invented types to one date only, at their placements', () => {
    const occurrence = Occurrence.planned(id('2030-01-06'));
    occurrence.apply({ type: 'addItem', item: { title: 'Quiz', target: 'quiz:1', itemType: 'item-type-a', placement: { section: 'opening', after: 'start' } } }, ctx);
    occurrence.apply({ type: 'addItem', item: { title: 'Board', target: 'board:1', itemType: 'item-type-b', placement: { section: 'closing', after: 'item-c' } } }, ctx);
    const describe = (entry) => (entry.itemType === 'item-type-a' ? { participants: { requirement: 'required', min: 1 } } : null);
    const resolved = resolve({ series: series(), occurrence, describe });
    expect(itemIds(resolved)).toEqual(['once-quiz', 'item-a', 'item-b', 'item-c', 'once-board', 'item-d']);
    expect(item(resolved, 'once-quiz')).toMatchObject({ scope: 'occurrence', launchability: 'participant', itemType: 'item-type-a' });
    expect(item(resolved, 'once-board')).toMatchObject({ launchability: 'plain' });
    expect(itemIds(resolve({ series: series(), occurrence: Occurrence.planned(id('2030-01-13')) }))).not.toContain('once-quiz');
  });

  it('hides, reorders and swaps with once and carry', () => {
    const occurrence = Occurrence.planned(id('2030-01-06'));
    occurrence.apply({ type: 'hide', itemId: 'item-b' }, ctx);
    occurrence.apply({ type: 'place', itemId: 'item-c', placement: { section: 'opening', after: 'start' } }, ctx);
    occurrence.apply({ type: 'changeItem', itemId: 'item-a', change: { selection: { value: 'song:7', mode: 'once' } } }, ctx);
    const resolved = resolve({ series: series(), occurrence });
    expect(itemIds(resolved)).toEqual(['item-c', 'item-a', 'item-b', 'item-d']);
    expect(item(resolved, 'item-b').state).toBe('hidden');
    expect(item(resolved, 'item-a')).toMatchObject({ target: 'song:7', source: 'once' });
  });

  it('a per-person parameter for one date merges over the defaults; unset drops a default', () => {
    const occurrence = Occurrence.planned(id('2030-01-06'));
    occurrence.apply({ type: 'changeItem', itemId: 'item-b', change: { parameters: { item: { level: UNSET }, perParticipant: { 'user:child-2': { mode: 'reader' } } } } }, ctx);
    const resolved = resolve({ series: series(), occurrence });
    expect(item(resolved, 'item-b').parameters.toPlain()).toEqual({
      itemType: 'item-type-a', schemaVersion: 1, item: { rounds: 3 },
      perParticipant: { 'user:child-1': { mode: 'image' }, 'user:child-2': { mode: 'reader' } },
    });
  });

  it('a one-off guest and a standing member away', () => {
    const occurrence = Occurrence.planned(id('2030-01-06'));
    occurrence.apply({ type: 'setPresence', ref: 'guest:guest-1', state: 'added' }, ctx);
    occurrence.apply({ type: 'setPresence', ref: 'user:child-1', state: 'away' }, ctx);
    const resolved = resolve({ series: series(), occurrence });
    expect(resolved.participants.map((entry) => entry.ref)).toEqual(['user:parent-1', 'user:child-2', 'guest:guest-1']);
    // Parameters for someone absent are ignored.
    expect(Object.keys(item(resolved, 'item-b').parameters.perParticipant)).toEqual([]);
    expect(item(resolved, 'item-b').audience).toEqual(['user:parent-1', 'user:child-2', 'guest:guest-1']);
  });

  it('a dangling ref is dropped with a diagnostic, and the meeting still resolves', () => {
    const occurrence = Occurrence.planned(id('2030-01-06'));
    occurrence.apply({ type: 'setPresence', ref: 'guest:guest-9', state: 'added' }, ctx);
    const display = new Map([['user:parent-1', { name: 'Parent 1' }], ['user:child-1', { name: 'Child 1' }], ['user:child-2', { name: 'Child 2' }]]);
    const resolved = resolve({ series: series(), occurrence, display });
    expect(resolved.participants.map((entry) => entry.ref)).toEqual(['user:parent-1', 'user:child-1', 'user:child-2']);
    expect(resolved.participants[0].display).toEqual({ name: 'Parent 1' });
    expect(resolved.diagnostics).toContainEqual(expect.objectContaining({ code: 'participant_unresolved', ref: 'guest:guest-9' }));
  });
});

describe('extra and standalone meetings', () => {
  it('an extra meeting from the template carries the items; an empty one only its own', () => {
    const fromTemplate = Occurrence.extra(id('2030-01-08'), { basis: 'template' });
    expect(itemIds(resolve({ series: series(), occurrence: fromTemplate }))).toEqual(['item-a', 'item-b', 'item-c', 'item-d']);
    const empty = Occurrence.extra(id('2030-01-08'), { basis: 'empty' });
    empty.apply({ type: 'addItem', item: { title: 'Quiz', target: 'quiz:1' } }, ctx);
    expect(itemIds(resolve({ series: series(), occurrence: empty }))).toEqual(['once-quiz']);
  });

  it('a split: an extra on the second date plus the item hidden on the first', () => {
    const first = Occurrence.planned(id('2030-01-06'));
    first.apply({ type: 'hide', itemId: 'item-d' }, ctx);
    const second = Occurrence.extra(id('2030-01-07'), { basis: 'empty' });
    second.apply({ type: 'addItem', item: { title: 'Item D part two', target: 'turn:child-1' } }, ctx);
    expect(item(resolve({ series: series(), occurrence: first }), 'item-d').state).toBe('hidden');
    expect(itemIds(resolve({ series: series(), occurrence: second }))).toEqual(['once-item-d-part-two']);
  });

  it('a meeting with no series: a series with no recurrence and one extra', () => {
    const standalone = series({ recurrence: { timezone: 'UTC', rolloverTime: '03:00', rules: [] }, sections: [], items: [], title: 'Game night' });
    const occurrence = Occurrence.extra(id('2030-02-01'), { basis: 'empty' });
    occurrence.apply({ type: 'addItem', item: { title: 'Quiz', target: 'quiz:1' } }, ctx);
    occurrence.apply({ type: 'setTitle', value: 'Game night with guests' }, ctx);
    const resolved = resolve({ series: standalone, occurrence });
    expect(itemIds(resolved)).toEqual(['once-quiz']);
    expect(resolved.title).toBe('Game night with guests');
  });
});

describe('ids and merging (O2, O8)', () => {
  it('a one-off id never collides with a series id, even after the series gains the slug', () => {
    const occurrence = Occurrence.planned(id('2030-01-06'));
    occurrence.apply({ type: 'addItem', item: { title: 'Quiz', target: 'quiz:1' } }, ctx);
    const grown = series();
    grown.apply({ type: 'addItem', item: { title: 'Quiz', target: 'quiz:2' }, placement: { section: 'closing' } }, ctx);
    const resolved = resolve({ series: grown, occurrence });
    expect(itemIds(resolved).filter((entry) => entry.endsWith('quiz'))).toEqual(['quiz', 'once-quiz']);
    expect(item(resolved, 'quiz').target).toBe('quiz:2');
    expect(item(resolved, 'once-quiz').target).toBe('quiz:1');
  });

  it('O8: a deleted series item makes its change inert and reported, not deleted', () => {
    const occurrence = Occurrence.planned(id('2030-01-06'));
    occurrence.apply({ type: 'hide', itemId: 'item-c' }, ctx);
    const shrunk = series();
    shrunk.apply({ type: 'removeItem', itemId: 'item-c' }, ctx);
    const resolved = resolve({ series: shrunk, occurrence });
    expect(itemIds(resolved)).not.toContain('item-c');
    expect(resolved.diagnostics).toContainEqual(expect.objectContaining({ code: 'change_inert', itemId: 'item-c' }));
    expect(occurrence.itemChanges.has('item-c')).toBe(true);
  });

  it('O8: a retitled item keeps its id and its change follows; a renamed one follows its alias', () => {
    const occurrence = Occurrence.planned(id('2030-01-06'));
    occurrence.apply({ type: 'hide', itemId: 'item-c' }, ctx);
    const changed = series();
    changed.apply({ type: 'changeItem', itemId: 'item-c', change: { title: 'New title' } }, ctx);
    expect(item(resolve({ series: changed, occurrence }), 'item-c')).toMatchObject({ title: 'New title', state: 'hidden' });
    changed.apply({ type: 'renameItem', itemId: 'item-c', slug: 'item-z' }, ctx);
    expect(item(resolve({ series: changed, occurrence }), 'item-z')).toMatchObject({ state: 'hidden' });
  });

  it("O8: a target or type change: once still wins; the date's parameters for the old type are ignored and flagged", () => {
    const occurrence = Occurrence.planned(id('2030-01-06'));
    occurrence.apply({ type: 'changeItem', itemId: 'item-b', change: { selection: { value: 'game:5', mode: 'once' }, parameters: { itemType: 'item-type-a', schemaVersion: 1, item: { rounds: 9 } } } }, ctx);
    const changed = series();
    changed.apply({ type: 'changeItem', itemId: 'item-b', change: { itemType: 'item-type-b', target: 'board:2', defaults: { itemType: 'item-type-b', schemaVersion: 1, item: {} } } }, ctx);
    const resolved = resolve({ series: changed, occurrence });
    expect(item(resolved, 'item-b')).toMatchObject({ target: 'game:5', source: 'once', itemType: 'item-type-b' });
    expect(item(resolved, 'item-b').parameters.toPlain().item).toEqual({});
    expect(resolved.diagnostics).toContainEqual(expect.objectContaining({ code: 'parameters_ignored', itemId: 'item-b' }));
  });

  it('O8: placements follow their anchors; a missing anchor goes to the end of its section, reported', () => {
    const occurrence = Occurrence.planned(id('2030-01-06'));
    occurrence.apply({ type: 'addItem', item: { title: 'Quiz', placement: { section: 'opening', after: 'item-a' } } }, ctx);
    occurrence.apply({ type: 'addItem', item: { title: 'Later', placement: { section: 'opening', after: 'once-quiz' } } }, ctx);
    const reordered = series();
    reordered.apply({ type: 'moveItem', itemId: 'item-a', placement: { section: 'closing' } }, ctx);
    let resolved = resolve({ series: reordered, occurrence });
    expect(itemIds(resolved)).toEqual(['item-b', 'item-c', 'item-d', 'item-a', 'once-quiz', 'once-later']);
    reordered.apply({ type: 'removeItem', itemId: 'item-a' }, ctx);
    resolved = resolve({ series: reordered, occurrence });
    expect(itemIds(resolved)).toEqual(['item-b', 'once-quiz', 'once-later', 'item-c', 'item-d']);
    expect(resolved.diagnostics).toContainEqual(expect.objectContaining({ code: 'placement_anchor_missing', itemId: 'once-quiz', anchor: 'item-a' }));
  });

  it("O8: a changed default follows unless the date overrode that key", () => {
    const occurrence = Occurrence.planned(id('2030-01-06'));
    occurrence.apply({ type: 'changeItem', itemId: 'item-b', change: { parameters: { item: { rounds: 5 } } } }, ctx);
    const changed = series();
    changed.apply({ type: 'setDefaults', itemId: 'item-b', parameters: { item: { rounds: 4, level: 2 } } }, ctx);
    expect(item(resolve({ series: changed, occurrence }), 'item-b').parameters.item).toEqual({ level: 2, rounds: 5 });
  });

  it("O8: a removed standing member's away entry and parameters go inert", () => {
    const occurrence = Occurrence.planned(id('2030-01-06'));
    occurrence.apply({ type: 'setPresence', ref: 'user:child-2', state: 'away' }, ctx);
    occurrence.apply({ type: 'changeItem', itemId: 'item-b', change: { parameters: { perParticipant: { 'user:child-2': { mode: 'reader' } } } } }, ctx);
    const changed = series();
    changed.apply({ type: 'removeStanding', ref: 'user:child-2' }, ctx);
    const resolved = resolve({ series: changed, occurrence });
    expect(resolved.participants.map((entry) => entry.ref)).toEqual(['user:parent-1', 'user:child-1']);
    expect(codes(resolved)).toEqual(expect.arrayContaining(['presence_inert', 'parameters_inert']));
  });

  it('O8: someone added who becomes standing is harmless', () => {
    const occurrence = Occurrence.planned(id('2030-01-06'));
    occurrence.apply({ type: 'setPresence', ref: 'guest:guest-1', state: 'added' }, ctx);
    const changed = series();
    changed.apply({ type: 'addStanding', ref: 'guest:guest-1' }, ctx);
    expect(resolve({ series: changed, occurrence }).participants.map((entry) => entry.ref)).toEqual(['user:parent-1', 'user:child-1', 'user:child-2', 'guest:guest-1']);
  });

  it('O8: a held date is never affected by a later series change', () => {
    const occurrence = Occurrence.planned(id('2030-01-06'));
    occurrence.markLaunched(new Date('2030-01-06T20:00:00Z'));
    occurrence.close('held', {
      at: new Date('2030-01-07T03:00:00Z'), on: LocalDate.parse('2030-01-07'),
      snapshot: HeldRecord.from({ heldAt: '2030-01-07T03:00:00Z', heldOn: '2030-01-07', items: [{ itemId: 'item-c', title: 'Item C', value: 'song:9' }], participants: [{ ref: 'user:parent-1', display: { name: 'Parent 1' } }] }),
    });
    const changed = series();
    changed.apply({ type: 'removeItem', itemId: 'item-c' }, ctx);
    const resolved = resolve({ series: changed, occurrence });
    expect(resolved).toMatchObject({ state: 'held', closed: true, diagnostics: [] });
    expect(itemIds(resolved)).toEqual(['item-c']);
  });

  it('a describe that throws falls back to the raw item and is reported', () => {
    const resolved = resolve({ series: series(), occurrence: Occurrence.planned(id('2030-01-06')), describe: () => { throw new Error('registry down'); } });
    expect(item(resolved, 'item-b')).toMatchObject({ launchability: 'plain', target: 'game:1' });
    expect(resolved.diagnostics).toContainEqual(expect.objectContaining({ code: 'describe_failed', itemId: 'item-b' }));
  });

  it('the resolver never throws on what a date names', () => {
    const occurrence = Occurrence.fromPlain({
      id: 'series-a/2030-01-06', origin: 'recurring', status: 'planned',
      itemChanges: { gone: { hidden: true, placement: { section: 'nowhere', after: 'also-gone' } } },
      oneOffItems: [{ id: 'once-x', title: 'X', audience: { only: ['user:nobody'] }, parameters: { itemType: 'gone-type', item: { a: 1 } }, placement: { section: 'nowhere', after: 'gone' } }],
      presence: { away: ['user:nobody'] },
    });
    const resolved = resolve({ series: series(), occurrence });
    expect(itemIds(resolved).at(-1)).toBe('once-x');
    expect(codes(resolved)).toEqual(expect.arrayContaining(['change_inert', 'placement_section_missing', 'presence_inert']));
  });
});

describe('rotations count what was played', () => {
  const s = series();
  const resolveOn = (occurrence, history) => resolve({ series: s, occurrence, latestHeld: { played: latestPlayed(history) } });

  it('each held date moves a rotation on; a once swap leaves it; a carry continues from the swap', () => {
    const first = Occurrence.planned(id('2030-01-06'));
    hold(first, resolveOn(first, []));
    const second = Occurrence.planned(id('2030-01-13'));
    second.apply({ type: 'changeItem', itemId: 'item-a', change: { selection: { value: 'song:3', mode: 'once' } } }, ctx);
    const secondResolved = resolveOn(second, [first]);
    expect(item(secondResolved, 'item-a').target).toBe('song:3');
    hold(second, secondResolved, latestPlayed([first]));
    const third = Occurrence.planned(id('2030-01-20'));
    expect(item(resolveOn(third, [first, second]), 'item-a').target).toBe('song:2');
    third.apply({ type: 'changeItem', itemId: 'item-a', change: { selection: { value: 'song:3', mode: 'carry' } } }, ctx);
    hold(third, resolveOn(third, [first, second]), latestPlayed([first, second]));
    expect(item(resolveOn(Occurrence.planned(id('2030-01-27')), [first, second, third]), 'item-a').target).toBe('song:1');
  });

  it('a rotation over people passes over someone away; their turn goes to the next present', () => {
    const first = Occurrence.planned(id('2030-01-06'));
    first.apply({ type: 'setPresence', ref: 'user:parent-1', state: 'away' }, ctx);
    expect(item(resolveOn(first, []), 'item-d').target).toBe('turn:child-1');
  });

  it('a template-basis extra counts', () => {
    const extra = Occurrence.extra(id('2030-01-08'), { basis: 'template' });
    hold(extra, resolveOn(extra, []));
    expect(item(resolveOn(Occurrence.planned(id('2030-01-13')), [extra]), 'item-a').target).toBe('song:2');
  });

  it("an empty-basis extra, a hidden item and one-off items don't count", () => {
    const empty = Occurrence.extra(id('2030-01-08'), { basis: 'empty' });
    empty.apply({ type: 'addItem', item: { title: 'Item A', target: 'song:3' } }, ctx);
    const emptyResolved = resolveOn(empty, []);
    expect(playedAtClose({ resolved: emptyResolved, outcome: 'held' })).toEqual({});
    hold(empty, emptyResolved);
    const hidden = Occurrence.planned(id('2030-01-13'));
    hidden.apply({ type: 'hide', itemId: 'item-a' }, ctx);
    const hiddenResolved = resolveOn(hidden, [empty]);
    expect(playedAtClose({ resolved: hiddenResolved, outcome: 'held' })).not.toHaveProperty('item-a');
    hold(hidden, hiddenResolved);
    expect(item(resolveOn(Occurrence.planned(id('2030-01-20')), [empty, hidden]), 'item-a').target).toBe('song:1');
  });

  it("skipped and lapsed dates don't count", () => {
    const resolved = resolveOn(Occurrence.planned(id('2030-01-06')), []);
    expect(playedAtClose({ resolved, outcome: 'skipped' })).toEqual({});
    expect(playedAtClose({ resolved, outcome: 'lapsed' })).toEqual({});
  });

  it('next and pick follow what was played', () => {
    const withKinds = series({
      sections: [{ id: 'opening', title: 'Opening', items: ['item-n', 'item-p'] }],
      items: [
        { id: 'item-n', title: 'Next', rule: { kind: 'next', within: 'container:1' } },
        { id: 'item-p', title: 'Pick', rule: { kind: 'pick', when_empty: 'hold', recent: 2 } },
      ],
    });
    const first = Occurrence.planned(id('2030-01-06'));
    first.apply({ type: 'changeItem', itemId: 'item-p', change: { selection: { value: 'pick:1', mode: 'carry' } } }, ctx);
    const sequences = { 'item-n': ['part:1', 'part:2'] };
    const firstResolved = resolve({ series: withKinds, occurrence: first, sequences });
    expect(item(firstResolved, 'item-n').target).toBe('part:1');
    hold(first, firstResolved);
    const second = Occurrence.planned(id('2030-01-13'));
    second.apply({ type: 'changeItem', itemId: 'item-p', change: { selection: { value: 'pick:1', mode: 'carry' } } }, ctx);
    const secondResolved = resolve({ series: withKinds, occurrence: second, sequences, latestHeld: first, recent: { 'item-p': ['pick:1'] } });
    expect(item(secondResolved, 'item-n').target).toBe('part:2');
    expect(item(secondResolved, 'item-p').flags).toContain('used_recently');
    expect(item(resolve({ series: withKinds, occurrence: Occurrence.planned(id('2030-01-13')), sequences, latestHeld: first }), 'item-p')).toMatchObject({ target: 'pick:1', flags: ['not_picked'] });
  });
});
