import { it, expect, afterEach } from 'vitest';
import step from './2026-12-15-anonymous-slots-to-guests.mjs';
import {
  programStepRig, programFixture, listFixture, settingsRow, participantOf, fakeItemTypes, SERIES, DATE, HELD_DATE, RIG_HOUSEHOLD,
} from '../programStepRig.mjs';
import { contentDigest } from '../../../application/OccurrenceWriter.mjs';
import { writtenListFile } from '../../../testing/writtenListIds.mjs';

const PROGRAM = `agendas/series/${SERIES}/program.yml`;
const listRel = (date) => ['series', SERIES, 'plans', writtenListFile(date)].join('/');

/** A people directory whose guest creation is idempotent by name, as the real one is. */
function directory() {
  const guests = [];
  const calls = [];
  return {
    guests,
    calls,
    async createGuest({ householdId, name }) {
      calls.push({ householdId, name });
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const existing = guests.find((guest) => guest.id === id);
      if (existing) return { id, created: false };
      guests.push({ id, name });
      return { id, created: true };
    },
  };
}

const people = () => [
  { id: 'user-parent-1', person: { kind: 'user', id: 'parent-1' } },
  { id: 'seat-a', anonymous: true, name: 'Guest One', on: [DATE] },
  { id: 'seat-b', anonymous: true },
];
const rows = () => ({ game: settingsRow({ ids: ['user-parent-1', 'seat-a'], values: { 'seat-a': 'x' } }) });

let rig;
let people$;
afterEach(() => rig.cleanup());

async function seeded() {
  people$ = directory();
  rig = await programStepRig(step, { listDigest: contentDigest, itemTypes: fakeItemTypes(), people: people$ });
  await rig.seedProgram(programFixture({ people: people(), rows: rows() }));
  await rig.seedList(listFixture({ participants: people().map(participantOf), rows: rows() }));
  await rig.seedList(listFixture({ date: HELD_DATE, status: 'held', participants: people().map(participantOf), rows: rows() }));
}

it('turns each nameless seat into a named guest from the directory, with every reference', async () => {
  await seeded();
  const held = rig.read(`agendas/${listRel(HELD_DATE)}`);
  const first = await rig.run();
  expect(first.outcome).toBe('done');
  // The program is written last, so a run that stops part-way still finds its seats.
  expect(first.rewritten).toEqual([listRel(DATE), `series/${SERIES}/program.yml`]);
  expect(people$.calls).toEqual([
    { householdId: RIG_HOUSEHOLD, name: 'Guest One' },
    { householdId: RIG_HOUSEHOLD, name: 'Guest' },
  ]);

  const program = (await rig.store.readProgram(rig.ids(SERIES))).document;
  expect(program.people).toEqual([
    { id: 'user-parent-1', person: { kind: 'user', id: 'parent-1' } },
    { id: 'guest-guest-one', person: { kind: 'guest', id: 'guest-one' }, on: [DATE] },
    { id: 'guest-guest', person: { kind: 'guest', id: 'guest' } },
  ]);
  expect(program.rows.game.setup.participants.ids).toEqual(['user-parent-1', 'guest-guest-one']);
  expect(program.rows.game.setup.settings.per_person).toEqual({ 'guest-guest-one': 'x' });
  expect(await rig.store.externalWrite(rig.ids(SERIES))).toBe(false);

  const list = (await rig.store.readOccurrence({ ...rig.ids(SERIES), date: DATE })).document;
  expect(list.participants).toEqual([
    { id: 'user-parent-1', person: { kind: 'user', id: 'parent-1' }, display: { name: 'parent-1', avatar: null } },
    { id: 'guest-guest-one', person: { kind: 'guest', id: 'guest-one' }, display: { name: 'Guest One', avatar: null } },
    { id: 'guest-guest', person: { kind: 'guest', id: 'guest' }, display: { name: 'Guest', avatar: null } },
  ]);
  expect(list.activity_settings.game.participants.ids).toEqual(['user-parent-1', 'guest-guest-one']);
  expect(list.written_from).toEqual({ program_revision: 4, digest: contentDigest(list) });
  expect(rig.read(`agendas/${listRel(HELD_DATE)}`)).toBe(held);
  expect(rig.logs).toContainEqual({ level: 'info', event: 'agenda.housekeeping.step', data: { stepId: step.id, action: 'guest', guestId: 'guest-one', created: true } });

  const programBytes = rig.read(PROGRAM);
  const second = await rig.run();
  expect(second.outcome).toBe('noop');
  expect(rig.read(PROGRAM)).toBe(programBytes);
  expect(people$.calls).toHaveLength(2);
});

it('two nameless seats never become one guest', async () => {
  people$ = directory();
  rig = await programStepRig(step, { listDigest: contentDigest, itemTypes: fakeItemTypes(), people: people$ });
  await rig.seedProgram(programFixture({ people: [{ id: 'seat-a', anonymous: true }, { id: 'seat-b', anonymous: true }], rows: rows() }));
  await rig.run();
  const program = (await rig.store.readProgram(rig.ids(SERIES))).document;
  expect(program.people.map((entry) => entry.person.id)).toEqual(['guest', 'guest-2']);
});

it('a malformed file fails the step: nothing is touched and no guest is created', async () => {
  await seeded();
  rig.write('agendas/series/series-b/program.yml', 'people: [\n');
  const program = rig.read(PROGRAM);
  const result = await rig.run();
  expect(result.outcome).toBe('failed');
  expect(rig.read(PROGRAM)).toBe(program);
  expect(people$.calls).toEqual([]);
});

it('is a no-op on a tree with no nameless seats, and needs no directory for it', async () => {
  rig = await programStepRig(step, { listDigest: contentDigest, itemTypes: fakeItemTypes(), people: null });
  await rig.seedProgram(programFixture({ people: [{ id: 'user-parent-1', person: { kind: 'user', id: 'parent-1' } }], rows: rows() }));
  expect((await rig.run()).outcome).toBe('noop');
});

it('two nameless seats with the same name become two guests, and a seat keeps its guest across the program and its lists', async () => {
  people$ = directory();
  rig = await programStepRig(step, { listDigest: contentDigest, itemTypes: fakeItemTypes(), people: people$ });
  const seats = [
    { id: 'user-parent-1', person: { kind: 'user', id: 'parent-1' } },
    { id: 'seat-a', anonymous: true, name: 'Guest' },
    { id: 'seat-b', anonymous: true, name: 'Guest' },
  ];
  const twoSeats = () => ({ game: settingsRow({ ids: ['seat-a', 'seat-b'], values: { 'seat-a': 'a', 'seat-b': 'b' } }) });
  await rig.seedProgram(programFixture({ people: seats, rows: twoSeats() }));
  await rig.seedList(listFixture({ participants: seats.map(participantOf), rows: twoSeats() }));
  expect((await rig.run()).outcome).toBe('done');

  const program = (await rig.store.readProgram(rig.ids(SERIES))).document;
  expect(program.people.slice(1)).toEqual([
    { id: 'guest-guest', person: { kind: 'guest', id: 'guest' } },
    { id: 'guest-guest-2', person: { kind: 'guest', id: 'guest-2' } },
  ]);
  expect(program.rows.game.setup.settings.per_person).toEqual({ 'guest-guest': 'a', 'guest-guest-2': 'b' });
  const list = (await rig.store.readOccurrence({ ...rig.ids(SERIES), date: DATE })).document;
  expect(list.participants.slice(1).map((participant) => participant.id)).toEqual(['guest-guest', 'guest-guest-2']);
  expect(list.activity_settings.game.settings.per_person).toEqual({ 'guest-guest': 'a', 'guest-guest-2': 'b' });
  expect(people$.guests.map((guest) => guest.name)).toEqual(['Guest', 'Guest 2']);
});

it('numbers repeated names across the whole program: a seat only a list has does not restart at the first name', async () => {
  people$ = directory();
  rig = await programStepRig(step, { listDigest: contentDigest, itemTypes: fakeItemTypes(), people: people$ });
  const programSeats = [{ id: 'seat-a', anonymous: true }, { id: 'seat-b', anonymous: true }];
  const listOnly = { id: 'seat-c', anonymous: true, display: { name: 'Guest', avatar: null } };
  const listRows = () => ({ game: settingsRow({ ids: ['seat-a', 'seat-c'], values: { 'seat-c': 'c' } }) });
  await rig.seedProgram(programFixture({ people: programSeats, rows: rows() }));
  await rig.seedList(listFixture({ participants: [...programSeats.map(participantOf), listOnly], rows: listRows() }));
  await rig.seedList(listFixture({ date: '2030-01-13', participants: [listOnly, ...programSeats.map(participantOf)], rows: listRows() }));
  expect((await rig.run()).outcome).toBe('done');

  const ids = async (date) => (await rig.store.readOccurrence({ ...rig.ids(SERIES), date })).document.participants.map((participant) => participant.id);
  expect(await ids(DATE)).toEqual(['guest-guest', 'guest-guest-2', 'guest-guest-3']);
  expect(await ids('2030-01-13')).toEqual(['guest-guest-3', 'guest-guest', 'guest-guest-2']);
  const later = (await rig.store.readOccurrence({ ...rig.ids(SERIES), date: '2030-01-13' })).document;
  expect(later.activity_settings.game.settings.per_person).toEqual({ 'guest-guest-3': 'c' });
  expect(people$.guests.map((guest) => guest.name)).toEqual(['Guest', 'Guest 2', 'Guest 3']);
});

it('a run that stops before the program is written finishes on a re-run with the same guests', async () => {
  people$ = directory();
  rig = await programStepRig(step, { listDigest: contentDigest, itemTypes: fakeItemTypes(), people: people$ });
  const seats = [{ id: 'seat-a', anonymous: true }, { id: 'seat-b', anonymous: true }];
  const seatRows = () => ({ game: settingsRow({ ids: ['seat-a', 'seat-b'], values: { 'seat-b': 'b' } }) });
  await rig.seedProgram(programFixture({ people: seats, rows: seatRows() }));
  await rig.seedList(listFixture({ participants: seats.map(participantOf), rows: seatRows() }));
  const writeProgram = rig.store.writeProgram;
  rig.store.writeProgram = async () => { throw Object.assign(new Error('crash'), { code: 'crash' }); };
  expect((await rig.run()).outcome).toBe('failed');
  rig.store.writeProgram = writeProgram;
  expect((await rig.run()).outcome).toBe('done');

  const program = (await rig.store.readProgram(rig.ids(SERIES))).document;
  const list = (await rig.store.readOccurrence({ ...rig.ids(SERIES), date: DATE })).document;
  expect(program.people.map((entry) => entry.id)).toEqual(['guest-guest', 'guest-guest-2']);
  expect(list.participants.map((participant) => participant.id)).toEqual(['guest-guest', 'guest-guest-2']);
  expect(list.activity_settings.game.settings.per_person).toEqual({ 'guest-guest-2': 'b' });
  expect(people$.guests).toHaveLength(2);
});
