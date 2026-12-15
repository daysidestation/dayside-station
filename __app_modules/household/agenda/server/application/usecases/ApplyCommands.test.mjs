import { describe, expect, it } from 'vitest';
import { ApplyCommands } from './ApplyCommands.mjs';
import { Undo } from './Undo.mjs';
import { ChangeRecurrence } from './ChangeRecurrence.mjs';
import { PromoteOneOff } from './PromoteOneOff.mjs';
import { SeriesSerialization } from '../SeriesSerialization.mjs';
import { memoryOccurrences } from '../../testing/occurrenceFakes.mjs';
import { fixedClock, memoryJournal, memorySeries } from '../../testing/commandFakes.mjs';
import { Occurrence } from '../../domain/entities/Occurrence.mjs';
import { OccurrenceResolver } from '../../domain/services/OccurrenceResolver.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';
import { LocalDate } from '../../domain/value-objects/LocalDate.mjs';
import { UNSET } from '../../domain/value-objects/ParameterSet.mjs';
import { WEEKDAYS } from '../../../portable/occurrences.mjs';

const dayOf = (date) => WEEKDAYS[LocalDate.parse(date).weekdayIndex()];
const DAY = dayOf('2030-01-06');
const household = 'household-a';
const code = (value) => expect.objectContaining({ name: 'ValidationError', code: value });

const seriesPlain = () => ({
  id: 'series-a',
  title: 'Series A',
  status: 'active',
  recurrence: { timezone: 'UTC', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: DAY }] },
  sections: [{ id: 'opening', title: 'Opening', items: ['item-a', 'item-b'] }],
  items: [
    { id: 'item-a', title: 'Item A', target: 'song:1', rule: { kind: 'rotate', values: ['song:1', 'song:2'] } },
    { id: 'item-b', title: 'Item B', target: 'game:1', itemType: 'item-type-a' },
  ],
  standing: ['user:parent-1', 'user:child-1'],
});

function rig({ now = '2030-01-02T12:00:00Z' } = {}) {
  const series = memorySeries(seriesPlain());
  const occurrences = memoryOccurrences();
  const journal = memoryJournal();
  const clock = fixedClock(now);
  const serialization = new SeriesSerialization();
  const logged = [];
  const logger = { info: () => {}, warn: (event, fields) => logged.push({ event, ...fields }), error: (event, fields) => logged.push({ event, ...fields }) };
  const deps = { series, occurrences, journal, clock, serialization, logger };
  const apply = new ApplyCommands(deps);
  const undo = new Undo({ ...deps, applyCommands: apply });
  const changeRecurrence = new ChangeRecurrence({ ...deps, applyCommands: apply });
  const promote = new PromoteOneOff({ ...deps, applyCommands: apply });
  const run = (opId, commands) => apply.execute({ householdId: household, seriesId: 'series-a', opId, commands });
  const read = async (date, sequence = 0) => occurrences.get({ householdId: household, occurrenceId: OccurrenceId.of('series-a', date, sequence) });
  const readSeries = () => series.get({ householdId: household, seriesId: 'series-a' });
  /** Makes the next `count` occurrence saves fail, as a crash between the journal and the save would. */
  const failSaves = (count = 1) => {
    const realSave = occurrences.save;
    let left = count;
    occurrences.save = async (input) => {
      if (left > 0) {
        left -= 1;
        throw new Error('power cut');
      }
      return realSave(input);
    };
  };
  return { series, occurrences, journal, clock, apply, undo, changeRecurrence, promote, run, read, readSeries, failSaves, logged };
}

const D1 = 'series-a/2030-01-06';
const D2 = 'series-a/2030-01-13';

describe('ApplyCommands', () => {
  it('applies a one-off item to one date, journaled with its inverse; the series is untouched', async () => {
    const r = rig();
    const out = await r.run('op-1', [{ aggregate: D1, type: 'addItem', item: { title: 'Quiz', target: 'quiz:1', itemType: 'item-type-b' } }]);
    expect(out.results).toEqual([{ itemId: 'once-quiz' }]);
    expect((await r.read('2030-01-06')).oneOffItems.map((item) => String(item.id))).toEqual(['once-quiz']);
    expect(r.series.saves).toEqual([]);
    const applied = r.journal.records.filter((record) => record.state === 'applied');
    expect(applied).toEqual([expect.objectContaining({ opId: 'op-1', index: 0, aggregate: D1, inverse: { type: 'removeItem', itemId: 'once-quiz', aggregate: D1 }, resultingVersion: 1 })]);
  });

  it('a repeated op id is a no-op and returns the same id', async () => {
    const r = rig();
    const first = await r.run('op-1', [{ aggregate: D1, type: 'addItem', item: { title: 'Quiz' } }]);
    const again = await r.run('op-1', [{ aggregate: D1, type: 'addItem', item: { title: 'Quiz' } }]);
    expect(again).toMatchObject({ replayed: true, results: first.results });
    expect(r.occurrences.saves).toHaveLength(1);
    expect((await r.read('2030-01-06')).oneOffItems).toHaveLength(1);
  });

  it('a batch touching two aggregates saves each once, one aggregate per command', async () => {
    const r = rig();
    await r.run('op-1', [
      { aggregate: D1, type: 'hide', itemId: 'item-a' },
      { aggregate: 'series', type: 'changeItem', itemId: 'item-b', change: { title: 'Renamed' } },
      { aggregate: D1, type: 'setPresence', ref: 'guest:guest-1', state: 'added' },
    ]);
    expect(r.occurrences.saves).toHaveLength(1);
    expect(r.series.saves).toHaveLength(1);
    expect(r.journal.records.filter((record) => record.state === 'applied').map((record) => record.index)).toEqual([0, 2, 1]);
  });

  it('an interrupted op resumes from its records and mints the same id', async () => {
    const r = rig();
    const realSave = r.occurrences.save;
    r.occurrences.save = async () => { throw new Error('disk gone'); };
    await expect(r.run('op-1', [
      { aggregate: 'series', type: 'changeItem', itemId: 'item-b', change: { title: 'Renamed' } },
      { aggregate: D1, type: 'addItem', item: { title: 'Quiz' } },
    ])).rejects.toThrow('disk gone');
    r.occurrences.save = realSave;
    expect(await r.journal.unfinished()).toEqual(['op-1']);
    // The series already landed; a retry (or the boot resume) finishes the rest only.
    await r.apply.resume({ householdId: household, seriesId: 'series-a' });
    expect(await r.journal.unfinished()).toEqual([]);
    expect(r.series.saves).toHaveLength(1);
    expect((await r.read('2030-01-06')).oneOffItems.map((item) => String(item.id))).toEqual(['once-quiz']);
    const again = await r.run('op-1', []);
    expect(again.results).toEqual([{}, { itemId: 'once-quiz' }]);
  });

  it('move keeps the original id; a collision is refused and nothing is written', async () => {
    const r = rig();
    await r.run('op-1', [{ aggregate: D1, type: 'move', to: '2030-01-08' }]);
    const moved = await r.read('2030-01-06');
    expect(moved.id.toString()).toBe(D1);
    expect(moved.effectiveDate.toString()).toBe('2030-01-08');
    await expect(r.run('op-2', [{ aggregate: D2, type: 'move', to: '2030-01-08' }])).rejects.toThrow(code('date_taken'));
    expect(await r.journal.find('op-2')).toEqual([]);
  });

  it('skip, and unskip with the collision check', async () => {
    const r = rig();
    await r.run('op-1', [{ aggregate: D2, type: 'skip' }]);
    await r.run('op-2', [{ aggregate: D1, type: 'move', to: '2030-01-13' }]);
    await expect(r.run('op-3', [{ aggregate: D2, type: 'unskip' }])).rejects.toThrow(code('date_taken'));
    await r.run('op-4', [{ aggregate: D1, type: 'move', to: '2030-01-06' }]);
    await r.run('op-5', [{ aggregate: D2, type: 'unskip' }]);
    expect((await r.read('2030-01-13')).status).toBe('planned');
  });

  it('a bonus, cancelled and un-cancelled; one on a moved-away date gets sequence 1', async () => {
    const r = rig();
    const bonus = await r.run('op-1', [{ type: 'addBonus', date: '2030-01-09', basis: 'empty' }]);
    expect(bonus.results).toEqual([{ occurrenceId: 'series-a/2030-01-09' }]);
    await r.run('op-2', [{ aggregate: 'series-a/2030-01-09', type: 'skip' }]);
    await r.run('op-3', [{ aggregate: 'series-a/2030-01-09', type: 'unskip' }]);
    expect((await r.read('2030-01-09')).toPlain()).toMatchObject({ origin: 'extra', basis: 'empty', status: 'planned' });
    await r.run('op-4', [{ aggregate: D1, type: 'move', to: '2030-01-07' }]);
    const second = await r.run('op-5', [{ type: 'addBonus', date: '2030-01-06', basis: 'template' }]);
    expect(second.results).toEqual([{ occurrenceId: 'series-a/2030-01-06-1' }]);
    await expect(r.run('op-6', [{ type: 'addBonus', date: '2030-01-01', basis: 'template' }])).rejects.toThrow(code('bonus_into_past'));
  });
});

describe('ApplyCommands: interrupted ops (review of PR #30)', () => {
  const resume = (r) => r.apply.resume({ householdId: household, seriesId: 'series-a' });

  it('an interrupted bonus is written when the op resumes', async () => {
    const r = rig();
    r.failSaves();
    await expect(r.run('op-1', [{ type: 'addBonus', date: '2030-01-09', basis: 'empty' }])).rejects.toThrow('power cut');
    await resume(r);
    expect((await r.read('2030-01-09')).toPlain()).toMatchObject({ origin: 'extra', basis: 'empty', status: 'planned' });
    expect(await r.journal.unfinished()).toEqual([]);
  });

  it('a group counts as landed only when every fragment it touched matches', async () => {
    const r = rig();
    r.failSaves();
    await expect(r.run('op-1', [
      { aggregate: D1, type: 'addItem', item: { title: 'Quiz' } },
      { aggregate: D1, type: 'setNote', value: null },
    ])).rejects.toThrow('power cut');
    await resume(r);
    expect((await r.read('2030-01-06')).oneOffItems.map((item) => String(item.id))).toEqual(['once-quiz']);
  });

  it('an op refused on resume is recorded failed, logged, and does not stop the ops after it', async () => {
    const r = rig();
    r.failSaves();
    await expect(r.run('op-1', [{ aggregate: D1, type: 'move', to: '2030-01-08' }])).rejects.toThrow('power cut');
    await r.run('op-2', [{ aggregate: D2, type: 'move', to: '2030-01-08' }]);
    r.failSaves();
    await expect(r.run('op-3', [{ aggregate: D2, type: 'setTitle', value: 'Later' }])).rejects.toThrow('power cut');
    expect(await r.journal.unfinished()).toEqual(['op-1', 'op-3']);
    expect(await resume(r)).toEqual(['op-3']);
    expect(await r.journal.unfinished()).toEqual([]);
    expect((await r.read('2030-01-13')).title).toBe('Later');
    expect((await r.read('2030-01-06')).movedTo).toBe(null);
    expect(r.logged).toContainEqual(expect.objectContaining({ event: 'agenda.command.op_failed', opId: 'op-1', code: 'date_taken' }));
    expect(r.journal.records.filter((record) => record.opId === 'op-1').at(-1)).toMatchObject({ state: 'failed', error: { code: 'date_taken' } });
    // A later retry of the same op id gets the same refusal, and the next boot has nothing to do.
    await expect(r.run('op-1', [])).rejects.toThrow(code('date_taken'));
    expect(await resume(r)).toEqual([]);
  });

  it('a command on a date that is no meeting is refused, and nothing is journaled', async () => {
    const r = rig();
    await expect(r.run('op-1', [{ aggregate: 'series-a/2030-01-07', type: 'setTitle', value: 'X' }])).rejects.toThrow(code('not_a_meeting'));
    await expect(r.run('op-2', [{ aggregate: 'series-a/2030-01-06-1', type: 'setTitle', value: 'X' }])).rejects.toThrow(code('not_a_meeting'));
    expect(r.journal.records).toEqual([]);
    await r.run('op-3', [{ type: 'addBonus', date: '2030-01-07', basis: 'empty' }]);
    await r.run('op-4', [{ aggregate: 'series-a/2030-01-07', type: 'setTitle', value: 'X' }]);
    expect((await r.read('2030-01-07')).title).toBe('X');
  });

  it('a first save refused as stale ends the op failed; undo of it is refused op_failed', async () => {
    const r = rig();
    const realSave = r.occurrences.save;
    r.occurrences.save = async () => { r.occurrences.save = realSave; throw Object.assign(new Error('changed since read'), { code: 'stale_version' }); };
    await expect(r.run('op-1', [{ aggregate: D1, type: 'setTitle', value: 'X' }])).rejects.toThrow('changed since read');
    expect(await r.journal.unfinished()).toEqual([]);
    expect(r.journal.records.at(-1)).toMatchObject({ state: 'failed', error: { code: 'stale_version' } });
    await expect(r.run('op-1', [])).rejects.toThrow(code('stale_version'));
    await expect(r.undo.execute({ householdId: household, seriesId: 'series-a', opId: 'op-1' })).rejects.toThrow(code('op_failed'));
  });

  it('a date moved back onto its own day is refused while another meeting was moved there', async () => {
    const r = rig();
    await r.run('op-1', [{ aggregate: D1, type: 'move', to: '2030-01-08' }]);
    await r.run('op-2', [{ aggregate: D2, type: 'move', to: '2030-01-06' }]);
    await expect(r.run('op-3', [{ aggregate: D1, type: 'move', to: '2030-01-06' }])).rejects.toThrow(code('date_taken'));
  });

  it('a command can name the bonus an earlier command of the batch added', async () => {
    const r = rig();
    const out = await r.run('op-1', [
      { type: 'addBonus', date: '2030-01-06', basis: 'empty' },
      { aggregate: { bonusOf: 0 }, type: 'addItem', item: { title: 'Quiz' } },
    ]);
    expect(out.results).toEqual([{ occurrenceId: 'series-a/2030-01-06-1' }, { itemId: 'once-quiz' }]);
    expect((await r.read('2030-01-06', 1)).oneOffItems.map((item) => String(item.id))).toEqual(['once-quiz']);
    expect((await r.read('2030-01-06')).oneOffItems).toEqual([]);
    await expect(r.run('op-2', [{ aggregate: { bonusOf: 0 }, type: 'skip' }])).rejects.toThrow(code('invalid_command'));
  });

  it("a date's parameters are stamped with the item's type, so a later type change flags them", async () => {
    const r = rig();
    await r.run('op-1', [{ aggregate: D1, type: 'changeItem', itemId: 'item-b', change: { parameters: { item: { rounds: 9 } } } }]);
    expect((await r.read('2030-01-06')).itemChanges.get('item-b').parameters.itemType).toBe('item-type-a');
    await r.run('op-1b', [{ aggregate: 'series', type: 'changeItem', itemId: 'item-b', change: { itemType: 'item-type-c' } }]);
    const resolved = OccurrenceResolver.resolve({ series: await r.readSeries(), occurrence: await r.read('2030-01-06') });
    expect(resolved.diagnostics).toContainEqual(expect.objectContaining({ code: 'parameters_ignored', itemId: 'item-b', field: 'parameters' }));
    await r.run('op-2', [{ aggregate: D1, type: 'addItem', item: { title: 'Quiz', itemType: 'item-type-b', parameters: { item: { rounds: 1 } } } }]);
    expect((await r.read('2030-01-06')).oneOffItems[0].parameters.itemType).toBe('item-type-b');
  });
});

describe('Undo', () => {
  const ops = [
    [D1, { type: 'addItem', item: { title: 'Quiz', target: 'quiz:1' } }],
    [D1, { type: 'hide', itemId: 'item-a' }],
    [D1, { type: 'place', itemId: 'item-b', placement: { section: 'opening', after: 'start' } }],
    [D1, { type: 'changeItem', itemId: 'item-a', change: { selection: { value: 'song:2', mode: 'carry' } } }],
    [D1, { type: 'changeItem', itemId: 'item-b', change: { parameters: { item: { rounds: UNSET }, perParticipant: { 'user:child-1': { mode: 'image' } } } } }],
    [D1, { type: 'setPresence', ref: 'guest:guest-1', state: 'added' }],
    [D1, { type: 'setPresence', ref: 'user:parent-1', state: 'away' }],
    [D1, { type: 'skip' }],
    [D1, { type: 'move', to: '2030-01-09' }],
    [D1, { type: 'setTitle', value: 'Special' }],
    [D1, { type: 'setNote', value: 'Bring snacks' }],
    [D1, { type: 'setDisplayStart', value: '18:30' }],
    ['series', { type: 'addItem', item: { title: 'Item C' }, placement: { section: 'opening' } }],
    ['series', { type: 'removeItem', itemId: 'item-b' }],
    ['series', { type: 'changeItem', itemId: 'item-a', change: { title: 'Renamed' } }],
    ['series', { type: 'setDefaults', itemId: 'item-b', parameters: { item: { rounds: 2 } } }],
    ['series', { type: 'renameItem', itemId: 'item-a', slug: 'item-z' }],
    ['series', { type: 'moveItem', itemId: 'item-a', placement: { section: 'opening', after: 'start' } }],
    ['series', { type: 'addSection', section: { title: 'Closing' } }],
    ['series', { type: 'renameSection', sectionId: 'opening', title: 'Start' }],
    ['series', { type: 'addStanding', ref: 'guest:guest-1' }],
    ['series', { type: 'removeStanding', ref: 'user:child-1' }],
    ['series', { type: 'changeRecurrence', rule: { frequency: 'weekly', day: dayOf('2030-01-08') }, since: '2030-01-10' }],
  ];

  it.each(ops.map(([aggregate, command]) => [command.type, aggregate, command]))('undo restores after %s (%s)', async (_type, aggregate, command) => {
    const r = rig();
    const before = aggregate === 'series' ? (await r.readSeries()).toPlain() : (await r.read('2030-01-06')).toPlain();
    await r.run('op-1', [{ aggregate, ...command }]);
    const out = await r.undo.execute({ householdId: household, seriesId: 'series-a', opId: 'op-1' });
    expect(out.opId).toBe('op-1:undo');
    const after = aggregate === 'series' ? (await r.readSeries()).toPlain() : (await r.read('2030-01-06')).toPlain();
    expect(after).toEqual(before);
  });

  it('undo of a bonus cancels it; the file is kept', async () => {
    const r = rig();
    await r.run('op-1', [{ type: 'addBonus', date: '2030-01-09', basis: 'template' }]);
    await r.undo.execute({ householdId: household, seriesId: 'series-a', opId: 'op-1' });
    expect((await r.read('2030-01-09')).toPlain()).toMatchObject({ origin: 'extra', status: 'skipped' });
  });

  it('undoing an op already undone is refused, and nothing is written', async () => {
    const r = rig();
    await r.run('op-1', [{ aggregate: D1, type: 'setTitle', value: 'Special' }]);
    await r.undo.execute({ householdId: household, seriesId: 'series-a', opId: 'op-1' });
    const saves = r.occurrences.saves.length;
    await expect(r.undo.execute({ householdId: household, seriesId: 'series-a', opId: 'op-1' })).rejects.toThrow(code('already_undone'));
    expect(r.occurrences.saves).toHaveLength(saves);
  });

  it('an undo cannot itself be undone (no redo)', async () => {
    const r = rig();
    await r.run('op-1', [{ aggregate: D1, type: 'setTitle', value: 'Special' }]);
    await r.undo.execute({ householdId: household, seriesId: 'series-a', opId: 'op-1' });
    await expect(r.undo.execute({ householdId: household, seriesId: 'series-a', opId: 'op-1:undo' })).rejects.toThrow(code('undo_of_undo'));
  });

  it('undo into a closed date is rejected', async () => {
    const r = rig();
    await r.run('op-1', [{ aggregate: D1, type: 'setTitle', value: 'Special' }]);
    const occurrence = await r.read('2030-01-06');
    occurrence.close('lapsed', { at: new Date('2030-01-07T03:00:00Z'), on: LocalDate.parse('2030-01-07') });
    await r.occurrences.save({ householdId: household, occurrence, expectedVersion: occurrence.version });
    await expect(r.undo.execute({ householdId: household, seriesId: 'series-a', opId: 'op-1' })).rejects.toThrow(code('occurrence_closed'));
  });

  it('undo is a conflict when the fragment it touched has changed since', async () => {
    const r = rig();
    await r.run('op-1', [{ aggregate: D1, type: 'setTitle', value: 'Special' }]);
    await r.run('op-2', [{ aggregate: D1, type: 'setTitle', value: 'Changed again' }]);
    await expect(r.undo.execute({ householdId: household, seriesId: 'series-a', opId: 'op-1' })).rejects.toThrow(code('undo_conflict'));
    // A change to another fragment does not block it.
    await r.run('op-3', [{ aggregate: D1, type: 'setNote', value: 'x' }]);
    await r.undo.execute({ householdId: household, seriesId: 'series-a', opId: 'op-2' });
  });

  it('an op that never ran cannot be undone', async () => {
    await expect(rig().undo.execute({ householdId: household, seriesId: 'series-a', opId: 'nope' })).rejects.toThrow(code('undo_unknown_op'));
  });
});

describe('ChangeRecurrence', () => {
  it('a change with since on or before today is refused', async () => {
    const r = rig();
    await expect(r.changeRecurrence.execute({ householdId: household, seriesId: 'series-a', opId: 'op-1', rule: { frequency: 'weekly', day: dayOf('2030-01-08') }, since: '2030-01-02' }))
      .rejects.toThrow(code('recurrence_since_not_future'));
  });

  it('writes only the series, leaves past closed dates and future one-offs intact, and reports kept old-day dates', async () => {
    const r = rig({ now: '2030-01-08T12:00:00Z' });
    const past = Occurrence.planned(OccurrenceId.of('series-a', '2030-01-06'));
    past.close('lapsed', { at: new Date('2030-01-07T03:00:00Z'), on: LocalDate.parse('2030-01-07') });
    r.occurrences.put(past);
    await r.run('op-0', [{ aggregate: 'series-a/2030-01-20', type: 'setPresence', ref: 'guest:guest-1', state: 'added' }]);
    const occurrenceSaves = r.occurrences.saves.length;
    const out = await r.changeRecurrence.execute({ householdId: household, seriesId: 'series-a', opId: 'op-1', rule: { frequency: 'weekly', day: dayOf('2030-01-08') }, since: '2030-01-10' });
    expect(out.diagnostics).toEqual([{ code: 'kept_old_day', occurrenceId: 'series-a/2030-01-20', date: '2030-01-20' }]);
    expect(r.occurrences.saves).toHaveLength(occurrenceSaves);
    expect((await r.read('2030-01-06')).status).toBe('lapsed');
    expect((await r.read('2030-01-20')).presence.added).toEqual(['guest:guest-1']);
  });
});

describe('PromoteOneOff', () => {
  it('moves a one-off item into the series from its date on, as one op that undo reverses', async () => {
    const r = rig();
    await r.run('op-1', [{ aggregate: D1, type: 'addItem', item: { title: 'Quiz', target: 'quiz:1', itemType: 'item-type-b', placement: { section: 'opening', after: 'item-a' }, parameters: { itemType: 'item-type-b', schemaVersion: 1, item: { rounds: 2 } } } }]);
    const out = await r.promote.execute({ householdId: household, seriesId: 'series-a', opId: 'op-2', occurrenceId: D1, itemId: 'once-quiz' });
    expect(out.results[0]).toEqual({ itemId: 'quiz' });
    const series = await r.readSeries();
    expect(series.sections[0].items.map(String)).toEqual(['item-a', 'quiz', 'item-b']);
    expect(series.item('quiz').toPlain()).toMatchObject({ target: 'quiz:1', itemType: 'item-type-b', availability: { span: { from: '2030-01-06' } }, defaults: { item: { rounds: 2 } } });
    expect((await r.read('2030-01-06')).oneOffItems).toEqual([]);
    await r.undo.execute({ householdId: household, seriesId: 'series-a', opId: 'op-2' });
    expect((await r.readSeries()).item('quiz')).toBe(null);
    expect((await r.read('2030-01-06')).oneOffItems.map((item) => String(item.id))).toEqual(['once-quiz']);
  });

  it('resumes after an interruption', async () => {
    const r = rig();
    await r.run('op-1', [{ aggregate: D1, type: 'addItem', item: { title: 'Quiz', target: 'quiz:1' } }]);
    const realSave = r.occurrences.save;
    r.occurrences.save = async () => { throw new Error('power cut'); };
    await expect(r.promote.execute({ householdId: household, seriesId: 'series-a', opId: 'op-2', occurrenceId: D1, itemId: 'once-quiz' })).rejects.toThrow('power cut');
    r.occurrences.save = realSave;
    expect((await r.readSeries()).item('quiz')).not.toBe(null);
    expect((await r.read('2030-01-06')).oneOffItems).toHaveLength(1);
    await r.apply.resume({ householdId: household, seriesId: 'series-a' });
    expect((await r.read('2030-01-06')).oneOffItems).toEqual([]);
    expect(r.series.saves).toHaveLength(1);
  });

  it('refuses an item that is not one of the date', async () => {
    await expect(rig().promote.execute({ householdId: household, seriesId: 'series-a', opId: 'op-1', occurrenceId: D1, itemId: 'once-nope' })).rejects.toThrow(code('item_not_found'));
  });
});
