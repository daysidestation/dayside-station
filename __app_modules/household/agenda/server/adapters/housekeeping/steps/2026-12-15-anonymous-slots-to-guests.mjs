import { ParticipantRef } from '../../../../portable/ParticipantRef.mjs';
import { changed, rekeyList, rekeyProgramRows } from './peopleReferences.mjs';
import { guestNameCandidate } from '../../../../../../../__capabilities/household-identity/portable/distinctGuest.mjs';

const UNNAMED = 'Guest';
// A directory that hands back one guest whatever the name would loop forever.
const MAX_CANDIDATES = 1000;

const refOf = (person) => `${person.kind}:${person.id}`;
const personsOf = (entries) => entries.filter((entry) => entry.person).map((entry) => refOf(entry.person));

/**
 * One series' guests, named once for the program and all its open lists: a seat
 * keeps one guest wherever it appears (by seat id), and a repeated name is
 * numbered across the whole series (`Guest`, `Guest 2`, ...), never per list.
 * A candidate whose guest is already someone in scope is passed over, so two
 * seats never collapse into one guest, nor a seat into an existing person.
 */
function seriesNamer(guestFor) {
  const seatGuests = new Map();
  const usedNames = new Set();
  const assignedRefs = new Set();
  return {
    of: (seatId) => seatGuests.get(seatId) ?? null,
    /** The guest for a seat not yet assigned; `scope` = {refs, ids} it must not collide with. */
    async assign(seat, scope) {
      if (seatGuests.has(seat.id)) return seatGuests.get(seat.id);
      const base = typeof seat.name === 'string' && seat.name.trim() ? seat.name.trim() : UNNAMED;
      for (let count = 1; count <= MAX_CANDIDATES; count += 1) {
        const name = guestNameCandidate(base, count);
        if (usedNames.has(name.toLowerCase())) continue;
        usedNames.add(name.toLowerCase());
        const ref = ParticipantRef.of('guest', await guestFor(name));
        const key = ref.entryKey();
        if (assignedRefs.has(ref.toString()) || scope.refs.has(ref.toString()) || scope.ids.has(key)) continue;
        assignedRefs.add(ref.toString());
        const guest = { id: key, person: { kind: ref.kind, id: ref.id } };
        seatGuests.set(seat.id, guest);
        return guest;
      }
      throw Object.assign(new Error('No distinct guest for a nameless seat'), { code: 'guest_unavailable', field: seat.id });
    },
  };
}

/** What the step would write for one series: `{program?, lists, notes}`. `guestFor(name)` names the guest. */
async function planSeries(ctx, seriesId, guestFor) {
  const program = await ctx.programs.read(seriesId);
  const lists = [];
  const notes = [];
  if (!program) return { program: null, lists, notes };
  const openLists = await ctx.programs.openLists(seriesId);
  const namer = seriesNamer(guestFor);

  // Program seats first, in program order, against the program alone: the
  // program is written last, so a re-run after a stop finds every one of them
  // and names them the same way.
  const programScope = { refs: new Set(personsOf(program.people)), ids: new Set(program.people.map((entry) => entry.id)) };
  for (const entry of program.people.filter((candidate) => candidate.anonymous === true)) {
    await namer.assign({ id: entry.id, name: entry.name }, programScope);
  }
  // Seats only a list has, against everyone in the series (a guest made by a
  // run that stopped part-way is somebody now, and is not handed out again).
  const seriesScope = {
    refs: new Set([...programScope.refs, ...openLists.flatMap(({ document }) => personsOf(document.participants))]),
    ids: new Set([...programScope.ids, ...openLists.flatMap(({ document }) => document.participants.map((participant) => participant.id))]),
  };
  for (const { document } of openLists) {
    for (const participant of document.participants.filter((candidate) => candidate.anonymous === true)) {
      await namer.assign({ id: participant.id, name: participant.display?.name }, seriesScope);
    }
  }

  for (const { document, path } of openLists) {
    const others = new Set(personsOf(document.participants));
    const listMap = {};
    for (const participant of document.participants.filter((candidate) => candidate.anonymous === true)) {
      const guest = namer.of(participant.id);
      if (others.has(refOf(guest.person))) {
        notes.push({ path, reason: 'identity_taken', fields: { entry: participant.id, ref: refOf(guest.person) } });
        continue;
      }
      others.add(refOf(guest.person));
      listMap[participant.id] = guest.id;
    }
    const next = rekeyList(ctx, document, listMap, (participant) => {
      const { anonymous: _anonymous, id, ...rest } = participant;
      const guest = namer.of(id);
      return { id: guest.id, person: guest.person, ...rest };
    });
    if (changed(document, next)) lists.push(next);
  }

  let nextProgram = null;
  const keyMap = {};
  for (const entry of program.people) {
    if (entry.anonymous === true) keyMap[entry.id] = namer.of(entry.id).id;
  }
  if (Object.keys(keyMap).length) {
    const people = program.people.map((entry) => {
      if (entry.anonymous !== true) return entry;
      const guest = namer.of(entry.id);
      const { anonymous, name, id, ...presence } = entry;
      return { id: guest.id, person: guest.person, ...presence };
    });
    nextProgram = rekeyProgramRows(ctx, { ...program, people }, keyMap);
  }
  return { program: nextProgram && changed(program, nextProgram) ? nextProgram : null, lists, notes };
}

/**
 * Nameless seats (`anonymous: true`) in programs and open lists become named
 * guests, created through the people directory (idempotent by name, so a re-run
 * finds the same guest), with every reference to the seat's id rewritten. A
 * repeated name is numbered across the series (`Guest`, `Guest 2`), so two seats
 * never share a guest; one seat keeps one guest in the program and every list.
 */
export default {
  id: '2026-12-15-anonymous-slots-to-guests',
  describe: 'Turn anonymous program seats into named guests from the people directory',
  async run(ctx) {
    if (!ctx.programs) throw Object.assign(new Error('Program store unavailable'), { code: 'port_unavailable', field: 'programs' });
    const seriesIds = await ctx.programs.seriesIds();
    // Every file is read and every change worked out first (no guest created):
    // a malformed file fails the step before anything is written.
    let previewed = 0;
    const preview = async () => { previewed += 1; return `preview-${previewed}`; };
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
        // Lists first, the program last: until the program is written its seats
        // are all still there, so a re-run names them the same and the lists agree.
        const programRevision = plan.program ? plan.program.revision + 1 : undefined;
        for (const list of plan.lists) {
          await ctx.programs.writeList(seriesId, list, { programRevision });
        }
        if (plan.program) await ctx.programs.writeProgram(seriesId, plan.program);
        wrote ||= Boolean(plan.program) || plan.lists.length > 0;
      });
    }
    return { outcome: wrote ? 'done' : 'noop' };
  },
};
