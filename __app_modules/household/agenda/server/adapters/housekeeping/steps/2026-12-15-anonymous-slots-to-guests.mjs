import { ParticipantRef } from '../../../../portable/ParticipantRef.mjs';
import { changed, rekeyList, rekeyProgramRows } from './peopleReferences.mjs';

const UNNAMED = 'Guest';

/** Distinct names for nameless seats, in order: `Guest`, `Guest 2`, ... (a repeated name the same way). */
function namer() {
  const used = new Map();
  return (name) => {
    const base = typeof name === 'string' && name.trim() ? name.trim() : UNNAMED;
    const count = (used.get(base.toLowerCase()) ?? 0) + 1;
    used.set(base.toLowerCase(), count);
    return count === 1 ? base : `${base} ${count}`;
  };
}

/**
 * For each anonymous record (`{id, name}`), the named guest it becomes:
 * `{old id -> {id: entry key, person}}`. A guest already among `people`, or an
 * entry key already taken, leaves the seat as it is (noted).
 */
async function guestsFor(seats, { people, ids, guestFor, path, notes }) {
  const nameOf = namer();
  const persons = new Set(people.filter((entry) => entry.person).map((entry) => `${entry.person.kind}:${entry.person.id}`));
  const taken = new Set(ids);
  const result = {};
  for (const seat of seats) {
    const guestId = await guestFor(nameOf(seat.name));
    const ref = ParticipantRef.of('guest', guestId);
    const key = ref.entryKey();
    if (persons.has(ref.toString())) {
      notes.push({ path, reason: 'identity_taken', fields: { entry: seat.id, ref: ref.toString() } });
      continue;
    }
    if (taken.has(key)) {
      notes.push({ path, reason: 'id_taken', fields: { entry: seat.id, id: key } });
      continue;
    }
    persons.add(ref.toString());
    taken.add(key);
    result[seat.id] = { id: key, person: { kind: ref.kind, id: ref.id } };
  }
  return result;
}

/** What the step would write for one series: `{program?, lists, notes}`. `guestFor(name)` names the guest. */
async function planSeries(ctx, seriesId, guestFor) {
  const program = await ctx.programs.read(seriesId);
  const lists = [];
  const notes = [];
  if (!program) return { program: null, lists, notes };
  const seats = program.people.filter((entry) => entry.anonymous === true);
  const guests = await guestsFor(seats.map((entry) => ({ id: entry.id, name: entry.name })), {
    people: program.people, ids: program.people.map((entry) => entry.id), guestFor, path: ctx.programs.programPath(seriesId), notes,
  });
  const keyMap = Object.fromEntries(Object.entries(guests).map(([old, guest]) => [old, guest.id]));
  let nextProgram = null;
  if (Object.keys(keyMap).length) {
    const people = program.people.map((entry) => {
      const guest = guests[entry.id];
      if (!guest) return entry;
      const { anonymous, name, id, ...presence } = entry;
      return { id: guest.id, person: guest.person, ...presence };
    });
    nextProgram = rekeyProgramRows(ctx, { ...program, people }, keyMap);
  }

  for (const { document, path } of await ctx.programs.openLists(seriesId)) {
    const anonymous = document.participants.filter((participant) => participant.anonymous === true);
    if (!anonymous.length) continue;
    // A seat the program renamed follows it; a seat only this list has (or one
    // left behind by a run that stopped after the program) gets its own guest.
    const own = anonymous.filter((participant) => !guests[participant.id]);
    const listGuests = { ...guests };
    Object.assign(listGuests, await guestsFor(own.map((participant) => ({ id: participant.id, name: participant.display?.name })), {
      people: [...document.participants, ...Object.values(guests)],
      ids: [...document.participants.map((participant) => participant.id), ...Object.values(guests).map((guest) => guest.id)],
      guestFor,
      path,
      notes,
    }));
    const listMap = Object.fromEntries(anonymous.filter((participant) => listGuests[participant.id]).map((participant) => [participant.id, listGuests[participant.id].id]));
    const next = rekeyList(ctx, document, listMap, (participant) => {
      const { anonymous: _anonymous, id, ...rest } = participant;
      const guest = listGuests[id];
      return { id: guest.id, person: guest.person, ...rest };
    });
    if (changed(document, next)) lists.push(next);
  }
  return { program: nextProgram && changed(program, nextProgram) ? nextProgram : null, lists, notes };
}

/**
 * Nameless seats (`anonymous: true`) in programs and open lists become named
 * guests, created through the people directory (idempotent by name, so a re-run
 * finds the same guest), with every reference to the seat's id rewritten.
 */
export default {
  id: '2026-12-15-anonymous-slots-to-guests',
  describe: 'Turn anonymous program seats into named guests from the people directory',
  async run(ctx) {
    if (!ctx.programs) throw Object.assign(new Error('Program store unavailable'), { code: 'port_unavailable', field: 'programs' });
    const seriesIds = await ctx.programs.seriesIds();
    // Every file is read and every change worked out first (no guest created):
    // a malformed file fails the step before anything is written.
    const preview = async () => 'guest';
    for (const seriesId of seriesIds) await planSeries(ctx, seriesId, preview);

    const guestFor = async (name) => {
      if (typeof ctx.people?.createGuest !== 'function') {
        throw Object.assign(new Error('People directory unavailable'), { code: 'port_unavailable', field: 'people' });
      }
      const created = await ctx.people.createGuest({ householdId: ctx.householdId, name });
      ctx.log.info?.('agenda.housekeeping.step', { stepId: ctx.stepId, action: 'guest', guestId: created.id, created: created.created ?? null });
      return created.id;
    };
    let wrote = false;
    for (const seriesId of seriesIds) {
      await ctx.programs.inLane(seriesId, async () => {
        const plan = await planSeries(ctx, seriesId, guestFor);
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
