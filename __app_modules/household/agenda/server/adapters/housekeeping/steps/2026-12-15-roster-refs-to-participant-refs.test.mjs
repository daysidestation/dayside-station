import { it, expect, afterEach } from 'vitest';
import step from './2026-12-15-roster-refs-to-participant-refs.mjs';
import {
  programStepRig, programFixture, listFixture, settingsRow, participantOf, fakeItemTypes, SERIES, DATE, HELD_DATE,
} from '../programStepRig.mjs';
import { contentDigest } from '../../../application/OccurrenceWriter.mjs';
import { writtenListFile } from '../../../testing/writtenListIds.mjs';

// Positional seat ids as the weekly-plan migration wrote them (built here, not quoted, for the id guard).
const seat = (n) => ['roster', n].join('-');
const PROGRAM = `agendas/series/${SERIES}/program.yml`;
const listRel = (date) => ['series', SERIES, 'plans', writtenListFile(date)].join('/');
const LIST = `agendas/${listRel(DATE)}`;
const HELD = `agendas/${listRel(HELD_DATE)}`;

const people = () => [
  { id: seat(0), person: { kind: 'user', id: 'parent-1' } },
  { id: seat(1), person: { kind: 'user', id: 'child-1' } },
  { id: 'user-child-2', person: { kind: 'user', id: 'child-2' } },
];
const rows = () => ({ game: settingsRow({ ids: [seat(0), seat(1)], values: { [seat(1)]: 'b', 'user-child-2': 'c' } }) });

let rig;
afterEach(() => rig.cleanup());

async function seeded(entries = people()) {
  rig = await programStepRig(step, { listDigest: contentDigest, itemTypes: fakeItemTypes() });
  await rig.seedProgram(programFixture({ people: entries, rows: rows() }));
  await rig.seedList(listFixture({ participants: entries.map(participantOf), rows: rows() }));
  await rig.seedList(listFixture({ date: HELD_DATE, status: 'held', participants: entries.map(participantOf), rows: rows() }));
}

it('renames positional people to entry keys, with every reference, in the program and open lists only', async () => {
  await seeded();
  const held = rig.read(HELD);
  const first = await rig.run();
  expect(first.outcome).toBe('done');
  expect(first.rewritten).toEqual([`series/${SERIES}/program.yml`, listRel(DATE)]);
  expect(first.archived).toEqual(expect.arrayContaining([`series/${SERIES}/program.yml`, `series/${SERIES}/program.digest`]));

  const program = (await rig.store.readProgram(rig.ids(SERIES))).document;
  expect(program.revision).toBe(4);
  expect(program.people.map((entry) => entry.id)).toEqual(['user-parent-1', 'user-child-1', 'user-child-2']);
  expect(program.rows.game.setup.participants.ids).toEqual(['user-parent-1', 'user-child-1']);
  expect(program.rows.game.setup.settings.per_person).toEqual({ 'user-child-1': 'b', 'user-child-2': 'c' });
  // The store's own write: the planner does not see a hand edit.
  expect(await rig.store.externalWrite(rig.ids(SERIES))).toBe(false);

  const list = (await rig.store.readOccurrence({ ...rig.ids(SERIES), date: DATE })).document;
  expect(list.revision).toBe(3);
  expect(list.participants.map((participant) => participant.id)).toEqual(['user-parent-1', 'user-child-1', 'user-child-2']);
  expect(list.activity_settings.game.participants.ids).toEqual(['user-parent-1', 'user-child-1']);
  expect(list.activity_settings.game.settings.per_person).toEqual({ 'user-child-1': 'b', 'user-child-2': 'c' });
  expect(list.written_from).toEqual({ program_revision: 4, digest: contentDigest(list) });

  expect(rig.read(HELD)).toBe(held);
  expect(rig.read(`agendas/_archive/${step.id}/series/${SERIES}/program.yml`)).toContain(seat(0));
  expect(rig.logs).toContainEqual({ level: 'info', event: 'agenda.housekeeping.step', data: expect.objectContaining({ stepId: step.id, action: 'rewrite', path: `series/${SERIES}/program.yml` }) });

  const programBytes = rig.read(PROGRAM);
  const listBytes = rig.read(LIST);
  const second = await rig.run();
  expect(second.outcome).toBe('noop');
  expect(second.rewritten).toEqual([]);
  expect(rig.read(PROGRAM)).toBe(programBytes);
  expect(rig.read(LIST)).toBe(listBytes);
});

it('leaves an entry whose new id is already taken, and logs it', async () => {
  const entries = [
    { id: seat(0), person: { kind: 'user', id: 'parent-1' } },
    { id: 'user-parent-1', person: { kind: 'guest', id: 'guest-1' } },
  ];
  rig = await programStepRig(step, { listDigest: contentDigest, itemTypes: fakeItemTypes() });
  await rig.seedProgram(programFixture({ people: entries, rows: { game: settingsRow({ ids: [seat(0)] }) } }));
  const result = await rig.run();
  expect(result.outcome).toBe('noop');
  expect((await rig.store.readProgram(rig.ids(SERIES))).document.people[0].id).toBe(seat(0));
  expect(rig.logs).toContainEqual({
    level: 'warn', event: 'agenda.housekeeping.skip',
    data: { stepId: step.id, path: `series/${SERIES}/program.yml`, reason: 'id_taken', entry: seat(0), id: 'user-parent-1' },
  });
});

it('a malformed file fails the step and nothing is touched', async () => {
  await seeded();
  rig.write('agendas/series/series-b/program.yml', 'people: [unclosed\n');
  const program = rig.read(PROGRAM);
  const list = rig.read(LIST);
  const result = await rig.run();
  expect(result.outcome).toBe('failed');
  expect(result.code).toBe('invalid_document');
  expect(rig.read(PROGRAM)).toBe(program);
  expect(rig.read(LIST)).toBe(list);
  expect(rig.exists(`agendas/_archive/${step.id}`)).toBe(false);
});

it('an open list that is not YAML fails the step before the program is written', async () => {
  await seeded();
  rig.write(LIST, 'status: open\nparticipants: [\n');
  const program = rig.read(PROGRAM);
  const result = await rig.run();
  expect(result.outcome).toBe('failed');
  expect(rig.read(PROGRAM)).toBe(program);
});
