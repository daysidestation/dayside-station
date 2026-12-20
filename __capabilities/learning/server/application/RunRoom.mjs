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

  // The host authorizes each command and supplies trusted bindings before dispatch.
  async execute(id, command, viewer) {
    const room = await this.storage.load(id);
    if (!room) throw new Error('Unknown room');
    const next = decide(room, command);
    if (next === room) return project(room, viewer);
    if (!await this.storage.save({ ...next, updatedAt: this.clock() }, room.revision)) return this.read(id, viewer);
    const { lesson, poll, index } = next;
    const beat = lesson.beats[index];
    if (command.type === 'reveal' || (command.type === 'close' && beat.answerKey == null)) {
      await this.outcome?.({ roomId: id, lessonId: lesson.id, publicationRevision: lesson.revision,
        beatId: beat.id, pollId: poll.id, totals: poll.totals, ...(poll.attributed && { results: poll.results }) });
    }
    return project(next, viewer);
  }
}
