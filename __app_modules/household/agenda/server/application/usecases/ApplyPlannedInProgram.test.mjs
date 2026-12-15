import { describe, it, expect, vi } from 'vitest';
import { ApplyPlannedInProgram } from './ApplyPlannedInProgram.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';

const ids = { householdId: 'home', seriesId: 'family' };
const program = {
  sections: [{ uid: 'main', rows: ['song'] }],
  rows: { song: { rule: { kind: 'repeat' } } },
  people: [{ id: 'p1', person: { kind: 'user', id: 'parent' } }],
};

/** `dates`: occurrence id → {origin, status, closed, effectiveDate}; `known`: op ids the program journal has. */
function setup({ dates = {}, known = [], doc = program } = {}) {
  const applied = [];
  const store = {
    readProgram: async () => ({ document: doc }),
    hasOp: async ({ opId }) => known.includes(opId),
  };
  const service = {
    applyCommands: vi.fn(async ({ commands }) => {
      applied.push(...commands);
      return { applied: commands.map((command) => command.op_id), rejected: [] };
    }),
    undo: vi.fn(),
  };
  const of = (key, entry) => ({
    id: OccurrenceId.parse(key), origin: entry.origin ?? 'recurring', status: entry.status ?? 'planned',
    isClosed: Boolean(entry.closed), effectiveDate: { toString: () => entry.effectiveDate ?? OccurrenceId.parse(key).date },
  });
  const occurrences = {
    get: async ({ occurrenceId }) => of(occurrenceId.toString(), dates[occurrenceId.toString()] ?? {}),
    listOpen: async () => Object.entries(dates).filter(([, entry]) => !entry.closed).map(([key, entry]) => of(key, entry)),
  };
  const planned = new ApplyPlannedInProgram({ store, program: service, series: { get: async () => ({ itemAliases: {} }) }, occurrences });
  return { planned, applied, service };
}

describe('ApplyPlannedInProgram (review)', () => {
  it('a replayed op answers as a replay, even when the program can no longer say the command', async () => {
    // The row the op named is gone since: translating again would refuse it planned_in_program.
    const { planned, applied } = setup({ known: ['op-1'], doc: { ...program, rows: {} } });
    const result = await planned.execute({ ...ids, opId: 'op-1', command: { aggregate: 'family/2030-01-13', type: 'changeItem', itemId: 'song', change: { selection: null } } });
    expect(result).toMatchObject({ opId: 'op-1', replayed: true, plannedIn: 'program' });
    expect(applied.map((command) => command.op_id)).toEqual(['op-1']);
  });

  it('a move onto the day of an open bonus meeting is refused date_taken (the Phase 7 collision rule)', async () => {
    const { planned, applied } = setup({ dates: { 'family/2030-01-16': { origin: 'extra' } } });
    await expect(planned.execute({ ...ids, opId: 'op-m', command: { aggregate: 'family/2030-01-13', type: 'move', to: '2030-01-16' } }))
      .rejects.toMatchObject({ code: 'date_taken' });
    expect(applied).toEqual([]);
    // A cancelled bonus does not take its day.
    const free = setup({ dates: { 'family/2030-01-16': { origin: 'extra', status: 'skipped' } } });
    await expect(free.planned.execute({ ...ids, opId: 'op-m2', command: { aggregate: 'family/2030-01-13', type: 'move', to: '2030-01-16' } }))
      .resolves.toMatchObject({ plannedIn: 'program' });
  });

  it('a closed date and a bonus meeting are named as what they are, never as a planner date', async () => {
    const closed = setup({ dates: { 'family/2030-01-06': { closed: true } } });
    await expect(closed.planned.execute({ ...ids, opId: 'op-c', command: { aggregate: 'family/2030-01-06', type: 'setNote', value: 'x' } }))
      .rejects.toMatchObject({ code: 'occurrence_closed', message: 'That meeting has closed: it can no longer change' });
    const bonus = setup({ dates: { 'family/2030-01-16': { origin: 'extra' } } });
    await expect(bonus.planned.execute({ ...ids, opId: 'op-b', command: { aggregate: 'family/2030-01-16', type: 'setPresence', ref: 'user:parent', state: 'away' } }))
      .rejects.toMatchObject({ code: 'planned_in_program', message: 'A bonus meeting has the people of the meeting dates: change them in the planner' });
    expect(closed.applied).toEqual([]);
    expect(bonus.applied).toEqual([]);
  });
});
