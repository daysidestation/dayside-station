import { ParticipantRef } from '../../../../portable/ParticipantRef.mjs';
import { changed } from './peopleReferences.mjs';

const PORT_METHODS = ['legacyDefinitionPeople', 'launchesDefinition', 'mergeLegacyParameters'];

function unavailable(field) {
  return Object.assign(new Error('Housekeeping port unavailable'), { code: 'port_unavailable', field });
}

/** `user:<id>` / `guest:<id>` of a person record, or null. */
function refOf(person) {
  try {
    return ParticipantRef.fromPerson(person).toString();
  } catch {
    return null;
  }
}

/**
 * Settings with each named person's values added where the setup has none,
 * keyed by `idOf(ref)`. A person `idOf` does not know is left out and reported.
 */
function merged(ctx, setup, definition, idOf, missing) {
  const perParticipant = {};
  for (const [ref, values] of Object.entries(definition.perParticipant)) {
    const id = idOf(ref);
    if (id) perParticipant[id] = values;
    else missing?.(ref);
  }
  return ctx.itemTypes.mergeLegacyParameters({ itemType: setup.consumer, parameters: setup.settings, perParticipant });
}

/** What the step would write for one series: `{program?, lists, notes}`. Reads only. */
async function planSeries(ctx, seriesId, definitions) {
  const program = await ctx.programs.read(seriesId);
  const lists = [];
  const notes = [];
  if (!program) return { program: null, lists, notes };
  const programPath = ctx.programs.programPath(seriesId);
  const programIds = new Map(program.people.filter((entry) => entry.person).map((entry) => [refOf(entry.person), entry.id]));
  const reported = new Set();

  const rows = {};
  for (const [rowId, row] of Object.entries(program.rows || {})) {
    let next = row;
    for (const definition of definitions) {
      if (!ctx.itemTypes.launchesDefinition(row.item, definition.definitionId)) continue;
      if (!next.setup) {
        notes.push({ path: programPath, reason: 'no_settings', fields: { row: rowId, definition: definition.definitionId } });
        continue;
      }
      const missing = (ref) => {
        const key = `${definition.definitionId} ${ref}`;
        if (reported.has(key)) return;
        reported.add(key);
        notes.push({ path: programPath, reason: 'not_in_program', fields: { ref, definition: definition.definitionId } });
      };
      const settings = merged(ctx, next.setup, definition, (ref) => programIds.get(ref), missing);
      next = { ...next, setup: { ...next.setup, settings } };
    }
    rows[rowId] = next;
  }
  const nextProgram = { ...program, rows };

  for (const { document, path } of await ctx.programs.openLists(seriesId)) {
    const listIds = new Map(document.participants.filter((entry) => entry.person).map((entry) => [refOf(entry.person), entry.id]));
    const activity = { ...document.activity_settings };
    for (const item of document.list.sections.flatMap((section) => section.items)) {
      for (const definition of definitions) {
        if (!ctx.itemTypes.launchesDefinition(item, definition.definitionId)) continue;
        const setup = activity[item.uid];
        if (!setup) {
          notes.push({ path, reason: 'no_settings', fields: { item: item.uid, definition: definition.definitionId } });
          continue;
        }
        // Someone not on this date's list simply does not play on it; the program note covers anyone missing altogether.
        activity[item.uid] = { ...setup, settings: merged(ctx, setup, definition, (ref) => listIds.get(ref)) };
      }
    }
    const next = { ...document, activity_settings: activity };
    if (changed(document, next)) lists.push(next);
  }
  return { program: changed(program, nextProgram) ? nextProgram : null, lists, notes };
}

/**
 * People named in item definitions (the definition documents under
 * `gaming/games/<id>/`: a fixed launch roster and per-person lists) move to the agenda: each
 * named person's values become per-person settings on every program row and
 * open-list item that launches that definition, keyed by the person's entry id,
 * only where the planner has set nothing for them. A person who is not in the
 * program is skipped (logged). Then the definition is written without its fixed
 * roster (`launch.*`); the per-person lists stay, as the item still reads them. The item type says what a definition names and what launches it; the
 * agenda knows neither.
 */
export default {
  id: '2026-12-15-move-people-out-of-game-rules',
  describe: 'Copy per-person values from item definitions into program settings; drop their fixed roster',
  async run(ctx) {
    const files = ctx.householdFiles;
    const definitions = [];
    for (const path of files.definitionPaths()) {
      const document = files.readYaml(path);
      if (document === null) continue;
      for (const method of PORT_METHODS) {
        if (typeof ctx.itemTypes?.[method] !== 'function') throw unavailable(method);
      }
      const definitionId = files.definitionId(path);
      const found = ctx.itemTypes.legacyDefinitionPeople({ definitionId, document });
      if (found) definitions.push({ path, definitionId, perParticipant: found.perParticipant });
    }
    if (!definitions.length) return { outcome: 'noop' };
    if (!ctx.programs) throw unavailable('programs');

    const seriesIds = await ctx.programs.seriesIds();
    let wrote = false;
    // Every file is read and every change worked out first: a malformed file fails the step before anything is written.
    for (const seriesId of seriesIds) await planSeries(ctx, seriesId, definitions);

    for (const seriesId of seriesIds) {
      await ctx.programs.inLane(seriesId, async () => {
        const plan = await planSeries(ctx, seriesId, definitions);
        for (const note of plan.notes) ctx.skip(note.path, note.reason, note.fields);
        const program = plan.program ? await ctx.programs.writeProgram(seriesId, plan.program) : null;
        for (const list of plan.lists) {
          await ctx.programs.writeList(seriesId, list, { programRevision: program?.revision });
        }
        wrote ||= Boolean(program) || plan.lists.length > 0;
      });
    }
    // Last, so a run stopped part-way still finds the people here next time. Only
    // the fixed roster (`launch.*`) leaves; a definition without one is its own
    // stripped form and is not rewritten (nor archived): it stays byte-identical.
    for (const { path, definitionId } of definitions) {
      const rewritten = files.rewriteYaml(path, (document) => ctx.itemTypes.legacyDefinitionPeople({ definitionId, document })?.stripped ?? document);
      wrote ||= Boolean(rewritten);
    }
    return { outcome: wrote ? 'done' : 'noop' };
  },
};
