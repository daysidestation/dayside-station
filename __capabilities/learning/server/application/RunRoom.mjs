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
    if (!await this.storage.save({ ...room, updatedAt: this.clock() }, null)) return this.read(id, viewer);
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
    const { pendingOutcome, ...acknowledged } = room;
    if (!pendingOutcome) return room;
    if (!this.outcome) throw new Error('Pending room outcome requires a consumer');
    await this.outcome(pendingOutcome);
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
    if (this.outcome && (command.type === 'reveal' || (command.type === 'close' && beat.answerKey == null))) {
      update.pendingOutcome = {
        eventId: 'outcome/' + poll.id, roomId: id, lessonId: lesson.id, publicationRevision: lesson.revision,
        beatId: beat.id, pollId: poll.id, totals: poll.totals, ...(poll.attributed && { results: poll.results }),
      };
    }
    // Trusted session changes and acknowledged external assignments share
    // the command's single commit. Nothing is called for a rejected command.
    if (beforeSave) await beforeSave(update);
    if (!await this.storage.save(update, room.revision)) return this.read(id, viewer);
    return project(await this.deliver(update), viewer);
  }
}
