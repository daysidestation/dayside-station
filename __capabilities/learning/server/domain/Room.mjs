import { presentationRequirements } from '../../portable/surfaces.mjs';
import { audienceBeat } from '../../portable/lesson.mjs';
import { modules } from '../../portable/registry.mjs';
import { openPoll, updateSlots, vote, handoff, closePoll, revealPoll, projectPoll } from './Poll.mjs';

// The host supplies a validated, pinned publication and authorized roster.
export function createRoom({ id, lesson, roster, mode = 'anonymous' }) {
  if (!['anonymous','named','tally'].includes(mode)) throw new Error('Invalid family mode');
  return { id, lesson, roster, mode, revision: 0, index: 0, poll: null, scores: {},
    references: [], commandIds: [], ended: false };
}

function transition(room, command) {
  const { poll, index, references, lesson } = room;
  const beat = lesson.beats[index];
  if (command.type === 'end') return { ended: true, poll: null, references: [] };
  if (command.type === 'reference' && typeof command.referenceId === 'string' && command.referenceId.trim()) {
    return { references: [...references, command.referenceId] };
  }
  if (references.length) return command.type === 'return' ? { references: references.slice(0,-1) } : null;
  if (command.type === 'mode' && !poll && index === 0 && ['anonymous','named','tally'].includes(command.mode)) {
    return { mode: command.mode };
  }
  if (command.type === 'roster' && command.roster) {
    return { roster: command.roster, poll: updateSlots(poll, command.roster) };
  }
  if (command.type === 'next' && poll?.status !== 'open' && index + 1 < lesson.beats.length) {
    return { index: index + 1, poll: null };
  }
  if (command.type !== 'open' && (!poll || command.pollId !== poll.id)) return null;
  let changed;
  switch (command.type) {
    case 'open': changed = !poll && openPoll(room, beat, command.deviceIds); break;
    case 'handoff': changed = handoff(room, command); break;
    case 'vote': changed = vote(room, beat, command); break;
    case 'close': changed = closePoll(poll, beat); break;
    case 'reveal': {
      changed = revealPoll(poll, beat);
      if (changed?.attributed && room.mode === 'tally') {
        let scores = room.scores;
        for (const { participantId, correct } of changed.results) {
          if (!correct) continue;
          const previous = Object.hasOwn(scores, participantId) ? scores[participantId] : 0;
          scores = { ...scores, [participantId]: previous + 1 };
        }
        return { poll: changed, scores };
      }
      break;
    }
  }
  return changed ? { poll: changed } : null;
}

// No-op identity lets persistence distinguish replays and stale controls.
export function decide(room, command) {
  if (room.ended || command?.revision !== room.revision || typeof command.commandId !== 'string' ||
      !command.commandId.trim() || room.commandIds.includes(command.commandId)) return room;
  const patch = transition(room, command);
  if (!patch) return room;
  return { ...room, ...patch, revision: room.revision + 1, commandIds: [...room.commandIds, command.commandId] };
}

export function project(room, viewer = 'audience', registry = modules) {
  const { id, revision, index, ended, lesson, references, mode, scores, poll } = room;
  const beat = lesson.beats[index];
  const view = { id, revision, ended, index, mode, scores, total: lesson.beats.length,
    beat: { ...audienceBeat(beat, registry), response: beat.response ?? 'none',
      attributed: beat.attributed ?? (mode !== 'anonymous') },
    referenceId: references.at(-1) ?? null, poll: projectPoll(poll) };
  if (viewer === 'presenter') {
    view.requirements = presentationRequirements(lesson, registry);
    view.roles = room.roster.roles ?? {};
    view.canReveal = poll?.status === 'closed' && beat.answerKey != null;
  }
  return view;
}
