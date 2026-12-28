import { coachMissContinuation } from '#shared/music/learnCoach.mjs';
import { inputRelease } from '../../portable/music/inputRelease.mjs';
import { practiceKeyOfScore } from '../../portable/music/practiceKey.mjs';
import { pairedEvidence } from './PianoApiServices.mjs';

const refuse = (status, message) => { throw Object.assign(new Error(message), { status }); };
const invalid = () => refuse(400, 'Invalid practice settings');
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 1024;
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const parts = value => Array.isArray(value) && value.length > 0 && value.length <= 2 && value.every(text);

function fields(value, keys) {
  if (!record(value)) invalid();
  const out = {};
  for (const key of keys.split(' ')) {
    if (!Object.hasOwn(value, key)) continue;
    const item = value[key];
    if (!(item === null || typeof item === 'boolean' || Number.isFinite(item) || text(item))) invalid();
    out[key] = item;
  }
  return out;
}

// A coach drill can temporarily step down to a shorter passage or one hand.
// Its parent chain is part of the launch, unlike take evidence and held keys.
function coachTask(task, depth = 0) {
  if (depth > 4 || !parts(task?.parts)) invalid();
  const out = fields(task, 'key scoreId fingerprint passageId skill label mode tempoPercent required consecutive completes mastery authoredSeries authoredStage legacySkill legacyRequired depth track assist stallSeconds review source reason rhythm unitKind stepDown leadIn leadInBars listenFirst hideNotation optional stepTempoPercent');
  out.parts = [...task.parts];
  out.range = fields(task.range, 'start end');
  out.criteria = fields(task.criteria, 'completeness cleanliness placement');
  if (task.allowance) out.allowance = fields(task.allowance, 'after cleanliness');
  if (task.parent) out.parent = coachTask(task.parent, depth + 1);
  return out;
}

function exercise(drill) {
  if (drill === null) return null;
  const out = fields(drill, 'scoreId revision passage mode bpm rung tempoPercent tempoStage source metronome countIn assist rhythm');
  if (![out.scoreId, out.revision, out.passage, out.mode, out.rung].every(text) ||
      !(out.bpm === null || Number.isFinite(out.bpm) && out.bpm > 0) || !parts(drill.hands)) invalid();
  out.hands = [...drill.hands];
  out.retry = drill.retry === null ? null : fields(drill.retry, 'count retriesUsed remaining reason depth');
  if (drill.task) out.task = coachTask(drill.task);
  return out;
}

function following(checkpoint, projection, passed) {
  const prior = checkpoint.drill;
  const { recommended, baseBpm } = projection;
  const task = passed || !prior.task ? recommended : coachMissContinuation(prior.task, projection);
  const sameStep = task && task.key === prior.task?.key && task.passageId === prior.passage;
  const misses = Number.isSafeInteger(prior.retry?.count) ? prior.retry.count : 0;
  const count = sameStep && !passed ? misses + 1 : 0;
  const bpm = task?.tempoPercent && baseBpm ? Math.round(baseBpm * task.tempoPercent / 100) : null;
  const drill = task ? exercise({
    scoreId: task.scoreId, revision: task.fingerprint, passage: task.passageId, hands: task.parts,
    mode: task.mode, bpm, rung: task.skill, tempoPercent: task.tempoPercent,
    countIn: sameStep ? prior.countIn ?? null : task.mode === 'cued',
    metronome: sameStep ? prior.metronome ?? null : task.mode !== 'free',
    retry: { count, depth: task.depth, reason: task.reason ?? null }, task,
  }) : null;
  return { ...checkpoint, sequence: checkpoint.sequence + 1, drill };
}

export class PairedPractice {
  #queues = new Map();
  // Transient recorder state never enters a checkpoint.
  #input = inputRelease();
  observeInput(message) { this.#input.observe(message); }

  constructor({ store, current, contactFor, studyDay, isLearner, coach }) {
    Object.assign(this, { store, current, contactFor, studyDay, isLearner, coach });
  }

  // Never hold a queue slot for an arbitrary client-supplied session. Revalidate
  // after waiting and synchronously at each durable acceptance, with no await.
  async mutate(a, operation) {
    const assertCurrent = () => {
      if (!this.current(a)) refuse(409, 'Practice grant expired');
    };
    assertCurrent();
    const key = a.sessionId;
    const previous = this.#queues.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(async () => {
      assertCurrent();
      const state = this.store.load(key);
      const commit = patch => {
        const updated = { ...state, ...patch };
        assertCurrent();
        this.store.save(key, updated);
        Object.assign(state, updated);
      };
      if (state.pending?.checkpoint) {
        const { checkpoint, evidence, coachEvent, acceptedAt } = state.pending;
        await this.coach.record(checkpoint.learnerId, practiceKeyOfScore(checkpoint.selection.piece),
          coachEvent, { evidence, acceptedAt });
        this.#complete(state.pending, commit);
      }
      return operation({ state, commit, assertCurrent });
    });
    this.#queues.set(key, next);
    try { return await next; }
    finally { if (this.#queues.get(key) === next) this.#queues.delete(key); }
  }

  #complete({ checkpoint, attemptId, signature, lastContact }, commit) {
    commit({ checkpoint, sequence: checkpoint.sequence, pending: null, lastContact,
      completed: { attemptId, signature, sequence: checkpoint.sequence } });
    return checkpoint;
  }

  finish(a, result) {
    return this.mutate(a, async ({ state, commit }) => {
      const { checkpoint, completed } = state;
      const { attemptId, coachEvent, sequence } = result ?? {};
      if (!checkpoint || !this.isLearner(checkpoint.learnerId)) refuse(403, 'Unknown piano learner');
      if (checkpoint.studyDay !== this.studyDay()) refuse(409, 'Stale assessment');
      const signature = this.store.signature(result);
      if (completed && completed.attemptId === attemptId) {
        if (completed.signature !== signature || completed.sequence !== state.sequence) refuse(409, 'Conflicting assessment');
        return checkpoint;
      }
      const { learnerId, drill } = checkpoint;
      if (!drill || sequence !== state.sequence) refuse(409, 'Stale assessment');
      const evidence = pairedEvidence(learnerId, result);
      const task = coachEvent.event.task;
      if (!task || task.scoreId !== drill.scoreId || task.fingerprint !== drill.revision
          || task.passageId !== drill.passage || task.mode !== drill.mode || task.skill !== drill.rung
          || JSON.stringify(task.parts) !== JSON.stringify(drill.hands)
          || JSON.stringify(coachTask(evidence.context?.learnCoachTask)) !== JSON.stringify(coachTask(task))
          || (drill.task && JSON.stringify(coachTask(task)) !== JSON.stringify(drill.task))) invalid();
      await this.coach.record(learnerId, practiceKeyOfScore(drill.scoreId), coachEvent, {
        evidence,
        accept: (projection, acceptedAt, passed) => {
          const next = following(checkpoint, projection, passed);
          if (checkpoint.studyDay !== this.studyDay()) refuse(409, 'Stale assessment');
          commit({ pending: { attemptId, signature, evidence, coachEvent, acceptedAt, checkpoint: next,
            lastContact: this.contactFor(a.deviceId)?.lastContact ?? null } });
        },
      });
      return this.#complete(state.pending, commit);
    });
  }

  snapshot(a) {
    return this.mutate(a, ({ state, assertCurrent }) => {
      const { checkpoint, sequence, lastContact } = state;
      const contact = this.contactFor(a.deviceId);
      const continuous = !!contact && Number.isFinite(lastContact) && contact.since <= lastContact + 6000
        && contact.lastContact >= lastContact;
      const studyDay = this.studyDay();
      assertCurrent();
      return { inputReleased: this.#input.released(), checkpoint: checkpoint && this.isLearner(checkpoint.learnerId) ? checkpoint : null, sequence, continuous, studyDay };
    });
  }

  async read(a) { return (await this.snapshot(a)).checkpoint; }

  save(a, next) {
    return this.mutate(a, ({ state, commit }) => {
      if (!next || next.sessionId !== a.sessionId || next.sequence !== state.sequence + 1 ||
          !Number.isSafeInteger(next.sequence) || next.studyDay !== this.studyDay()) refuse(409, 'Stale practice update');
      if (!text(next.learnerId) || !this.isLearner(next.learnerId)) refuse(403, 'Unknown piano learner');
      if (state.checkpoint && this.isLearner(state.checkpoint.learnerId) && state.checkpoint.learnerId !== next.learnerId) refuse(409, 'Exit before changing learner');
      const { sessionId, sequence, learnerId, studyDay } = next;
      const selection = fields(next.selection, 'shelf page piece');
      const drill = exercise(next.drill);
      if (drill && drill.scoreId !== selection.piece) invalid();
      const checkpoint = { sessionId, sequence, learnerId, studyDay, selection, drill };
      commit({ sequence, checkpoint, exited: false, lastContact: this.contactFor(a.deviceId)?.lastContact ?? null });
    });
  }

  clear(a, sequence) {
    return this.mutate(a, ({ state, commit }) => {
      const expected = state.sequence + 1;
      if ((sequence !== undefined && sequence !== expected) || !Number.isSafeInteger(expected)) refuse(409, 'Stale exit');
      commit({ sequence: expected, checkpoint: null, exited: true, lastContact: this.contactFor(a.deviceId)?.lastContact ?? null });
    });
  }
}
