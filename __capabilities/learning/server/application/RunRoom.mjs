import { createRoom, decide, project } from '../domain/Room.mjs';
import { familyEvidence } from './ports/RoomPorts.mjs';

export class RunRoom {
  /** @param {import('./ports/RoomPorts.mjs').RoomPorts} ports */
  constructor({ clock, roster, content, storage, outcome, evidence = familyEvidence }) {
    Object.assign(this, { clock, roster, content, storage, outcome, evidence });
  }

  async start(launch, viewer) {
    const { id, mode } = launch;
    const existing = await this.storage.load(id);
    if (existing) return project(existing, viewer);
    const [lesson, roster] = await Promise.all([this.content(launch), this.roster(launch)]);
    const room = createRoom({ id, mode, lesson, roster });
    if (
      !(await this.storage.save(
        { ...room, ...(launch.policy && { policy: launch.policy }), updatedAt: this.clock() },
        null,
      ))
    )
      return this.read(id, viewer);
    return project(room, viewer);
  }

  async read(id, viewer) {
    const room = await this.storage.load(id);
    if (!room) throw new Error('Unknown room');
    return project(room, viewer);
  }

  // Acknowledging delivery leaves the public control revision unchanged.
  // Any concurrent replay uses the same eventId at the consumer.
  async deliver(room) {
    const { pendingOutcome, pendingEvidence, ...acknowledged } = room;
    if (!pendingOutcome && !pendingEvidence) return room;
    if (pendingEvidence) {
      if (this.evidence === familyEvidence) throw new Error('Missing evidence consumer');
      await this.evidence(pendingEvidence);
    }
    if (pendingOutcome) {
      if (!this.outcome) throw new Error('Pending room outcome requires a consumer');
      await this.outcome(pendingOutcome);
    }
    if (await this.storage.save(acknowledged, room.revision)) return acknowledged;
    return this.storage.load(room.id);
  }

  // The host authorizes each command and supplies trusted bindings before dispatch.
  async execute(id, command, viewer, { beforeSave } = {}) {
    const stored = await this.storage.load(id);
    if (!stored) throw new Error('Unknown room');
    const room = await this.deliver(stored);
    const next = decide(room, command);
    if (next === room) return project(room, viewer);
    const { lesson, poll, index } = next;
    const beat = lesson.beats[index];
    const update = { ...next, updatedAt: this.clock() };
    if (command.type === 'close' && room.policy && beat.graded && poll.attributed) {
      update.pendingEvidence = {
        attemptId: id,
        policy: room.policy,
        roster: room.roster,
        poll,
        beat,
        lesson: { id: lesson.id, revision: lesson.revision },
        closedAt: update.updatedAt,
      };
    }
    if (
      this.outcome &&
      (command.type === 'reveal' || (command.type === 'close' && beat.answerKey == null))
    ) {
      update.pendingOutcome = {
        eventId: 'outcome/' + poll.id,
        roomId: id,
        lessonId: lesson.id,
        publicationRevision: lesson.revision,
        beatId: beat.id,
        pollId: poll.id,
        totals: poll.totals,
        ...(poll.attributed && { results: poll.results }),
      };
    }
    // Trusted session changes and acknowledged external assignments share
    // the command's single commit. Nothing is called for a rejected command.
    if (beforeSave) await beforeSave(update);
    if (!(await this.storage.save(update, room.revision))) return this.read(id, viewer);
    return project(await this.deliver(update), viewer);
  }
}

export function createAssignedRooms({ repository, evidence, clock, newId, openReference }) {
  const runner = (storage) =>
    new RunRoom({
      storage,
      evidence,
      clock,
      roster: (launch) => launch.roster,
      content: (launch) => launch.lesson,
    });
  async function present(room, view) {
    const { lesson, roster } = room;
    const beat = lesson.beats[view.index];
    const references = (beat.references ?? []).map(({ id, title, code, reason }) => ({
      id,
      title,
      code,
      reason,
    }));
    // Only the navigation ID belongs in the room. Resolve live material for this request.
    const reference = view.referenceId
      ? await openReference(lesson.id, lesson.revision, beat.id, view.referenceId)
      : undefined;
    return {
      ...view,
      roster,
      references,
      reference,
      fixedRoster: true,
      deviceId: roster.bindings.teacher ? 'teacher' : undefined,
    };
  }
  return {
    // Installed hosts may supply a stable attempt identity so that a lost
    // start acknowledgement cannot allocate a second room.
    start(launch, id = newId()) {
      return repository.serialized(id, async (tx) =>
        present(launch, await runner(tx).start({ ...launch, id }, 'presenter')),
      );
    },
    // A committed command may still have evidence awaiting delivery. Settle
    // that outbox before acknowledging it, without repeating the transition.
    receipt(id, authorize, commandId) {
      return repository.serialized(id, async (tx) => {
        const room = await tx.load();
        if (!room) return null;
        await authorize(room.policy, room.roster);
        const applied = room.commandIds.includes(commandId);
        if (applied) await runner(tx).deliver(room);
        return { applied, revision: room.revision, ended: room.ended };
      });
    },
    access(id, authorize, command, options) {
      return repository.serialized(id, async (tx) => {
        const room = await tx.load();
        await authorize(room?.policy, room?.roster);
        const beat = room.lesson.beats[room.index];
        if (
          command?.type === 'reference' &&
          !room.commandIds.includes(command.commandId) &&
          (room.references.length || !beat.references?.some((ref) => ref.id === command.referenceId))
        ) {
          throw Object.assign(Error('Reference unavailable'), { status: 409 });
        }
        const service = runner(tx);
        const view = command
          ? await service.execute(id, command, 'presenter', options)
          : await service.read(id, 'presenter');
        return present(room, view);
      });
    },
  };
}
