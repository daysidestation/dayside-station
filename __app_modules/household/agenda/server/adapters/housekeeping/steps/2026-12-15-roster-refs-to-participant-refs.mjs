import { ParticipantRef } from '../../../../portable/ParticipantRef.mjs';
import { changed, rekeyList, rekeyProgramRows } from './peopleReferences.mjs';

/** A people entry id that names a seat by its position, from the weekly-plan migration. */
const POSITIONAL = /^roster-\d+$/;

/**
 * What the step would write for one series, from what is on disk now:
 * `{program?, lists: [document], notes: [{path, reason, fields}]}`. Pure apart
 * from reads; a malformed file throws.
 */
async function planSeries(ctx, seriesId) {
  const program = await ctx.programs.read(seriesId);
  if (!program) return { lists: [], notes: [] };
  const programPath = ctx.programs.programPath(seriesId);
  const notes = [];
  const taken = new Set(program.people.map((entry) => entry.id));
  const keyMap = {};
  for (const entry of program.people) {
    if (!POSITIONAL.test(entry.id) || !entry.person) continue;
    let ref;
    try {
      ref = ParticipantRef.fromPerson(entry.person);
    } catch {
      notes.push({ path: programPath, reason: 'not_a_participant_ref', fields: { entry: entry.id } });
      continue;
    }
    const key = ref.entryKey();
    if (taken.has(key)) {
      notes.push({ path: programPath, reason: 'id_taken', fields: { entry: entry.id, id: key } });
      continue;
    }
    taken.add(key);
    keyMap[entry.id] = key;
  }
  let next = null;
  if (Object.keys(keyMap).length) {
    const people = program.people.map((entry) => (keyMap[entry.id] ? { ...entry, id: keyMap[entry.id] } : entry));
    next = rekeyProgramRows(ctx, { ...program, people }, keyMap);
  }
  // A list follows the program: a positional participant takes the id the
  // program now gives that person (also after a run that wrote the program and
  // stopped before its lists).
  const people = next?.people ?? program.people;
  const idOf = (person) => people.find((entry) => entry.person?.kind === person.kind && entry.person?.id === person.id)?.id;
  const lists = [];
  for (const { document } of await ctx.programs.openLists(seriesId)) {
    const used = new Set(document.participants.map((participant) => participant.id));
    const listMap = {};
    for (const participant of document.participants) {
      if (!POSITIONAL.test(participant.id) || !participant.person) continue;
      const id = idOf(participant.person);
      if (id && !POSITIONAL.test(id) && !used.has(id)) {
        listMap[participant.id] = id;
        used.add(id);
      }
    }
    const rewritten = rekeyList(ctx, document, listMap);
    if (changed(document, rewritten)) lists.push(rewritten);
  }
  return { program: next && changed(program, next) ? next : null, lists, notes };
}

/**
 * Program people whose entry id is a position (`roster-<n>`) get the id the
 * planner mints for a person, `<kind>-<id>`, and every reference to the old id
 * follows: chosen players, the item type's per-person settings, and the open
 * written lists. Held lists are history and are left as they are. An entry
 * whose new id is already taken keeps its old one (logged).
 */
export default {
  id: '2026-12-15-roster-refs-to-participant-refs',
  describe: 'Rename positional program people ids to participant entry keys, with every reference',
  async run(ctx) {
    if (!ctx.programs) throw Object.assign(new Error('Program store unavailable'), { code: 'port_unavailable', field: 'programs' });
    const seriesIds = await ctx.programs.seriesIds();
    // Every file is read and every change worked out first: a malformed file fails the step before anything is written.
    for (const seriesId of seriesIds) await planSeries(ctx, seriesId);
    let wrote = false;
    for (const seriesId of seriesIds) {
      await ctx.programs.inLane(seriesId, async () => {
        const plan = await planSeries(ctx, seriesId);
        for (const note of plan.notes) ctx.skip(note.path, note.reason, note.fields);
        const program = plan.program ? await ctx.programs.writeProgram(seriesId, plan.program) : null;
        for (const list of plan.lists) {
          await ctx.programs.writeList(seriesId, list, { programRevision: program?.revision });
        }
        wrote ||= Boolean(program) || plan.lists.length > 0;
      });
    }
    return { outcome: wrote ? 'done' : 'noop' };
  },
};
