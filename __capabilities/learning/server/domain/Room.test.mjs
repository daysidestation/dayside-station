import { describe, expect, it } from 'vitest';
import { createRoom, decide, project } from './Room.mjs';
import { RunRoom } from '../application/RunRoom.mjs';

const participants = ['a','b','guest:c'].map(participant_id => ({
  participant_id, identity: { kind: participant_id.startsWith('guest:') ? 'guest' : 'user' },
  display: { name: participant_id.toUpperCase() },
}));
const roster = { participants, bindings: { pad: 'a', phone: 'a', other: 'b', guest: 'guest:c' } };
const lesson = { id: 'lesson', revision: 7, beats: [
  { id: 'q', use: 'choice@1', with: { options: ['x','y'], rawScan: 'private' },
    response: 'each', answerKey: 0, hints: 'private' },
  { id: 'end', use: 'text@1', with: { text: 'done' } },
] };
function seed(overrides = {}, settings = {}) {
  return createRoom({ id: 'r', roster, lesson: { ...lesson, beats: [
    { ...lesson.beats[0], ...overrides }, lesson.beats[1],
  ] }, ...settings });
}
const command = (room, type, extra = {}) => ({
  type, revision: room.revision, commandId: 'cmd-' + room.revision, pollId: room.poll?.id, ...extra,
});
const send = (room, type, extra) => decide(room, command(room, type, extra));
const open = (room = seed()) => send(room, 'open', { deviceIds: ['pad','phone','other','unknown'] });
const vote = (room, deviceId, choice) => send(room, 'vote', { deviceId, choice });

describe('poll boundaries', () => {
  it('freezes paired slots, replaces one answer and drops anonymous detail at close', () => {
    let room = vote(open(), 'pad', 0);
    expect(vote(room, 'phone', 0)).toBe(room);
    room = vote(room, 'phone', 1);
    room = send(room, 'roster', { roster: { ...roster, bindings: { pad: 'b', phone: 'a', other: 'b' } } });
    expect(vote(room, 'pad', 0)).toBe(room);
    room = vote(room, 'unknown', 0);
    room = vote(room, 'late', 1);
    room = send(room, 'handoff', { fromDeviceId: 'late', deviceId: 'new' });
    expect(vote(room, 'late', 0)).toBe(room);
    room = vote(room, 'new', 0);
    expect(project(room).poll).toMatchObject({ count: 3 });
    expect(JSON.stringify(project(room))).not.toMatch(/private|answerKey|phone|unknown|ballot|totals/);
    room = send(room, 'close');
    expect(room.poll).toEqual({ id: expect.any(String), status: 'closed', attributed: false, totals: [2,1] });
    expect(vote(room, 'other', 1)).toBe(room);
    expect(project(room).poll).not.toHaveProperty('answerKey');
    expect(project(send(room, 'reveal')).poll).toMatchObject({ answerKey: 0, totals: [2,1] });
  });

  it('accepts only the first respondent in one mode and ignores replay and stale commands', () => {
    const room = open(seed({ response: 'one' }));
    const first = vote(room, 'pad', 0);
    expect(vote(first, 'other', 1)).toBe(first);
    expect(send(first, 'close', { revision: room.revision })).toBe(first);
    expect(send(first, 'close', { pollId: 'old' })).toBe(first);
    expect(send(first, 'close', { commandId: 'cmd-1' })).toBe(first);
    expect(vote(first, 'pad', -1)).toBe(first);
    expect(send(vote(first, 'phone', 1), 'close').poll.totals).toEqual([0,1]);
  });

  it('scores named respondents once, preserving ballots across rebinding', () => {
    let room = open(seed({}, { mode: 'tally' }));
    expect(vote(room, 'unknown', 0)).toBe(room);
    room = vote(vote(room, 'pad', 0), 'other', 1);
    room = send(room, 'roster', { roster: { ...roster, bindings: { new: 'a', pad: 'b' } } });
    expect(vote(room, 'new', 0)).toBe(room);
    room = send(room, 'close');
    expect(project(room).poll.results).toEqual([
      { participantId: 'a', choice: 0 }, { participantId: 'b', choice: 1 },
    ]);
    room = send(room, 'reveal');
    expect(project(room).poll.results.map(r => r.correct)).toEqual([true,false]);
    expect(project(room).scores).toEqual({ a: 1 });
    expect(send(room, 'reveal')).toBe(room);
    expect(send(room, 'open')).toBe(room);
  });

  it('respects explicit anonymity and never scores opinions', () => {
    expect(open(seed({ attributed: false }, { mode: 'tally' })).poll.attributed).toBe(false);
    const room = send(vote(open(seed({ answerKey: undefined }, { mode: 'tally' })), 'guest', 0), 'close');
    expect(send(room, 'reveal')).toBe(room);
    expect(project(room).scores).toEqual({});
  });

  it('suspends votes during nested references and ends control at exit', () => {
    const room = vote(open(), 'pad', 0);
    const nested = send(send(room, 'reference', { referenceId: 'one' }), 'reference', { referenceId: 'two' });
    expect(send(nested, 'next')).toBe(nested);
    expect(vote(nested, 'other', 0)).toBe(nested);
    const back = send(nested, 'return');
    expect(project(back).referenceId).toBe('one');
    const resumed = send(back, 'return');
    expect(resumed.poll).toEqual(room.poll);
    expect(project(send(send(resumed, 'close'), 'next')).beat.id).toBe('end');
    const ended = send(resumed, 'end');
    expect(send(ended, 'close')).toBe(ended);
  });
});

it('persists pinned revisions, supplies a Games outcome once and skips family evidence', async () => {
  let saved = null;
  const games = [], evidence = [];
  const runner = new RunRoom({
    clock: () => 42, roster: async () => roster, content: async () => lesson,
    storage: { load: async () => saved, save: async (room, previous) => {
      expect(previous).toBe(saved?.revision ?? null);
      saved = JSON.parse(JSON.stringify(room));
      return true;
    } },
    outcome: event => games.push(event), evidence: event => evidence.push(event),
  });
  await runner.start({ id: 'r', mode: 'named' });
  for (const type of ['open','vote','close','reveal']) {
    const action = command(saved, type, { deviceId: 'pad', choice: 0 });
    const view = await runner.execute('r', action);
    expect(view).not.toHaveProperty('lesson');
    await runner.execute('r', action);
  }
  expect(saved.updatedAt).toBe(42);
  expect(games).toHaveLength(1);
  expect(games[0]).toMatchObject({ roomId: 'r', lessonId: 'lesson', publicationRevision: 7,
    beatId: 'q', results: [{ participantId: 'a', choice: 0, correct: true }] });
  expect(evidence).toEqual([]);
});

it('preserves an initially unidentified slot when its holder later pairs a phone', () => {
  const start = vote(open(seed({}, { roster: { participants, bindings: {} } })), 'pad', 0);
  const paired = send(start, 'roster', { roster: { participants, bindings: { pad: 'a', companion: 'a' } } });
  const changed = vote(paired, 'companion', 1);
  expect(send(changed, 'close').poll.totals).toEqual([0,1]);
});

it('shows assignments to a presenter without disclosing private bindings or hints', () => {
  const room = seed({}, { roster: { ...roster, roles: { a: ['presenter'] } } });
  expect(project(room)).not.toHaveProperty('roles');
  expect(project(room, 'presenter').roles).toEqual({ a: ['presenter'] });
  expect(JSON.stringify(project(room, 'presenter'))).not.toMatch(/phone|private|answerKey/);
});

it('a preconnected companion may edit the existing ballot after pairing', () => {
  const start = vote(open(seed({}, { roster: { participants, bindings: {} } })), 'pad', 0);
  const paired = send(start, 'roster', { roster: { participants, bindings: { phone: 'a', pad: 'a' } } });
  expect(send(vote(paired, 'phone', 1), 'close').poll.totals).toEqual([0,1]);
});

it('keeps the cast pad ballot when joining a pre-bound phone with no ballot', () => {
  const start = open(seed({}, { roster: { participants, bindings: { phone: 'a' } } }));
  const paired = send(vote(start, 'pad', 0), 'roster', { roster });
  expect(vote(paired, 'phone', 0)).toBe(paired);
  const changed = vote(paired, 'phone', 1);
  expect(vote(changed, 'pad', 1)).toBe(changed);
  expect(send(changed, 'close').poll.totals).toEqual([0,1]);
});

it('retries a persisted outcome after acknowledgement loss without scoring twice', async () => {
  let saved = send(vote(open(seed({}, { mode: 'tally' })), 'pad', 0), 'close');
  const action = command(saved, 'reveal');
  const events = [];
  const ports = {
    clock: () => 50,
    storage: { load: async () => saved, save: async (room, previous) => {
      if (previous !== saved.revision) return false;
      saved = JSON.parse(JSON.stringify(room));
      return true;
    } },
    outcome: event => {
      events.push(event);
      if (events.length === 1) throw new Error('lost acknowledgement');
    },
  };
  await expect(new RunRoom(ports).execute('r', action)).rejects.toThrow('lost acknowledgement');
  expect(saved.pendingOutcome).toEqual(events[0]);
  expect(events[0].eventId).toEqual(expect.any(String));
  expect(project(saved)).not.toHaveProperty('pendingOutcome');
  const restarted = new RunRoom(ports);
  await restarted.execute('r', action);
  expect(saved.pendingOutcome).toBeUndefined();
  const view = await restarted.execute('r', action);
  expect(view.scores).toEqual({ a: 1 });
  expect(events).toEqual([events[0], events[0]]);
});

it('projects only requirement metadata for every pinned slide to presenters', () => {
  const room = seed();
  expect(project(room).requirements).toBeUndefined();
  expect(project(room, 'presenter').requirements).toEqual([
    {id:'q', use:'choice@1', response:'each'},
    {id:'end', use:'text@1', response:'none'},
  ]);
});
