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
  expect(first.rewritten).toEqual([`series/${SERIES}/program.yml`, listRel(DATE)]);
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
