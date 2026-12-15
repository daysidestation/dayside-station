import { it, expect, afterEach } from 'vitest';
import yaml from 'js-yaml';
import step from './2026-12-15-move-people-out-of-game-rules.mjs';
import {
  programStepRig, programFixture, listFixture, settingsRow, participantOf, fakeItemTypes, SERIES, DATE, HELD_DATE,
} from '../programStepRig.mjs';
import { contentDigest } from '../../../application/OccurrenceWriter.mjs';
import { writtenListFile } from '../../../testing/writtenListIds.mjs';

const DEFINITION = 'gaming/games/game-a/rules.yml';
const OTHER_DEFINITION = 'gaming/games/game-b/rules.yml';
const PROGRAM = `agendas/series/${SERIES}/program.yml`;
const listRel = (date) => ['series', SERIES, 'plans', writtenListFile(date)].join('/');

const people = () => [
  { id: 'user-parent-1', person: { kind: 'user', id: 'parent-1' } },
  { id: 'user-child-1', person: { kind: 'user', id: 'child-1' } },
];
// The planner already chose a value for parent-1: it must survive.
const rows = () => ({
  game: settingsRow({ values: { 'user-parent-1': 'planner' } }),
  other: settingsRow({ definitionId: 'game-c' }),
});
const named = () => ({ 'user:parent-1': 'from-definition', 'user:child-1': 'image', 'user:child-9': 'reader' });
const definition = () => yaml.dump({ rounds: 2, launch: { participants: ['parent-1', 'child-1'], autostart: true }, named: named() });
// Per-person lists and no fixed roster, with a comment: nothing to strip.
const LISTS_ONLY = `# the lobby reads these
rounds: 3
named:
  'user:child-1': image   # keep
`;

let rig;
afterEach(() => rig.cleanup());

async function seeded() {
  rig = await programStepRig(step, { listDigest: contentDigest, itemTypes: fakeItemTypes() });
  await rig.seedProgram(programFixture({ people: people(), rows: rows() }));
  await rig.seedList(listFixture({ participants: people().map(participantOf), rows: rows() }));
  await rig.seedList(listFixture({ date: HELD_DATE, status: 'held', participants: people().map(participantOf), rows: rows() }));
  rig.write(DEFINITION, definition());
  rig.write(OTHER_DEFINITION, yaml.dump({ rounds: 1 }));
}

it('moves named people into the settings of every item that launches the definition, never over the planner', async () => {
  await seeded();
  const held = rig.read(`agendas/${listRel(HELD_DATE)}`);
  const other = rig.read(OTHER_DEFINITION);
  const first = await rig.run();
  expect(first.outcome).toBe('done');
  expect(first.rewritten).toEqual([`series/${SERIES}/program.yml`, listRel(DATE), DEFINITION]);

  const program = (await rig.store.readProgram(rig.ids(SERIES))).document;
  expect(program.revision).toBe(4);
  expect(program.rows.game.setup.settings.per_person).toEqual({ 'user-parent-1': 'planner', 'user-child-1': 'image' });
  expect(program.rows.other.setup.settings.per_person).toEqual({});
  expect(await rig.store.externalWrite(rig.ids(SERIES))).toBe(false);

  const list = (await rig.store.readOccurrence({ ...rig.ids(SERIES), date: DATE })).document;
  expect(list.activity_settings.game.settings.per_person).toEqual({ 'user-parent-1': 'planner', 'user-child-1': 'image' });
  expect(list.written_from).toEqual({ program_revision: 4, digest: contentDigest(list) });
  expect(rig.read(`agendas/${listRel(HELD_DATE)}`)).toBe(held);

  // The definition keeps everything but its fixed roster; the original is archived first.
  expect(yaml.load(rig.read(DEFINITION))).toEqual({ rounds: 2, named: named() });
  expect(rig.read(`agendas/_archive/${step.id}/${DEFINITION}`)).toBe(definition());
  expect(rig.read(OTHER_DEFINITION)).toBe(other);
  expect(rig.logs).toContainEqual({
    level: 'warn', event: 'agenda.housekeeping.skip',
    data: { stepId: step.id, path: `series/${SERIES}/program.yml`, reason: 'not_in_program', ref: 'user:child-9', definition: 'game-a' },
  });
  expect(rig.logs).toContainEqual({ level: 'info', event: 'agenda.housekeeping.step', data: { stepId: step.id, action: 'rewrite', path: DEFINITION, bytes: Buffer.byteLength(definition()) } });

  const programBytes = rig.read(PROGRAM);
  const second = await rig.run();
  expect(second.outcome).toBe('noop');
  expect(rig.read(PROGRAM)).toBe(programBytes);
});

it('a malformed definition fails the step and nothing is touched', async () => {
  await seeded();
  rig.write(OTHER_DEFINITION, 'rounds: [1\n');
  const program = rig.read(PROGRAM);
  const result = await rig.run();
  expect(result.outcome).toBe('failed');
  expect(result.code).toBe('invalid_document');
  expect(rig.read(PROGRAM)).toBe(program);
  expect(rig.read(DEFINITION)).toBe(definition());
  expect(rig.exists(`agendas/_archive/${step.id}`)).toBe(false);
});

it('a malformed program fails the step and the definition keeps its people', async () => {
  await seeded();
  rig.write('agendas/series/series-b/program.yml', 'rows: {\n');
  const result = await rig.run();
  expect(result.outcome).toBe('failed');
  expect(rig.read(DEFINITION)).toBe(definition());
});

it('fails, touching nothing, when no item type can read a definition', async () => {
  rig = await programStepRig(step, { listDigest: contentDigest, itemTypes: null });
  rig.write(DEFINITION, definition());
  const result = await rig.run();
  expect(result).toMatchObject({ outcome: 'failed', code: 'port_unavailable' });
  expect(rig.read(DEFINITION)).toBe(definition());
});

it('keeps the per-person lists in the definition and strips only its launch block', async () => {
  await seeded();
  await rig.run();
  const kept = yaml.load(rig.read(DEFINITION));
  expect(kept).not.toHaveProperty('launch');
  expect(kept.named).toEqual(named());
});

it('leaves a definition with no launch block byte-identical and unarchived, and still copies its people into the settings', async () => {
  await seeded();
  rig.write(DEFINITION, LISTS_ONLY);
  const first = await rig.run();
  expect(first.outcome).toBe('done');
  expect(rig.read(DEFINITION)).toBe(LISTS_ONLY);
  expect(rig.exists(`agendas/_archive/${step.id}/${DEFINITION}`)).toBe(false);
  expect(first.rewritten).not.toContain(DEFINITION);
  const program = (await rig.store.readProgram(rig.ids(SERIES))).document;
  expect(program.rows.game.setup.settings.per_person).toEqual({ 'user-parent-1': 'planner', 'user-child-1': 'image' });
});

it('a run that stops after archiving the program, before its rewrite, finishes on a re-run even after the program changed', async () => {
  await seeded();
  const writeProgram = rig.store.writeProgram;
  rig.store.writeProgram = async () => { throw Object.assign(new Error('crash'), { code: 'crash' }); };
  expect((await rig.run()).outcome).toBe('failed');
  rig.store.writeProgram = writeProgram;
  expect(rig.exists(`agendas/_archive/${step.id}/series/${SERIES}/program.yml`)).toBe(true);
  expect(rig.read(DEFINITION)).toBe(definition());
  const first = rig.read(`agendas/_archive/${step.id}/series/${SERIES}/program.yml`);

  // The planner saves the program in between: the archive no longer matches it.
  const joined = [...people(), { id: 'user-child-2', person: { kind: 'user', id: 'child-2' } }];
  await rig.seedProgram({ ...programFixture({ people: joined, rows: rows() }), revision: 5 });
  const live = rig.read(PROGRAM);
  const rerun = await rig.run();
  expect(rerun.outcome).toBe('done');
  // The first archive is kept; the live program is archived beside it.
  expect(rig.read(`agendas/_archive/${step.id}/series/${SERIES}/program.yml`)).toBe(first);
  expect(rig.read(`agendas/_archive/${step.id}/series/${SERIES}/program.yml.1`)).toBe(live);
  const program = (await rig.store.readProgram(rig.ids(SERIES))).document;
  expect(program.rows.game.setup.settings.per_person).toEqual({ 'user-parent-1': 'planner', 'user-child-1': 'image' });
  expect(yaml.load(rig.read(DEFINITION))).toEqual({ rounds: 2, named: named() });
});
