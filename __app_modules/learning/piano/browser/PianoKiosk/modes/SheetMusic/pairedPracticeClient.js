import { inputRelease } from '../../../../portable/music/inputRelease.mjs';
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { DaysideAPI } from '../../../../../../../frontend/src/lib/api.mjs';

const path = 'api/v1/piano/paired-practice';
export const PairedPracticeContext = createContext(null);
export const usePairedPractice = () => useContext(PairedPracticeContext);
export const grantHeaders = grant => grant ? {
  'X-Piano-Instance': grant.instanceId,
  'X-Piano-Generation': grant.generation,
  'X-Piano-Session': grant.sessionId,
} : {};

export function restore(checkpoint, { learnerId, studyDay, continuous, revision }) {
  if (!checkpoint || checkpoint.learnerId !== learnerId) return 'picker';
  if (!continuous || checkpoint.studyDay !== studyDay) return 'confirm';
  return checkpoint.drill?.task && checkpoint.drill.revision === revision ? 'drill' : 'picker';
}

export function readPractice({ grant, isCurrent }) {
  if (!isCurrent()) throw new Error('Expired piano grant');
  return DaysideAPI(path, {}, 'GET', { headers: grantHeaders(grant) });
}

// This queue lives for one grant only. An ambiguous write invalidates the local
// sequence. The host reads the durable result again before mounting another take.
export function createPairedPractice({ grant, isCurrent, snapshot, invalidate, api = DaysideAPI }) {
  let { checkpoint, sequence, continuous, studyDay } = snapshot;
  const local = inputRelease();
  let tail = Promise.resolve();
  let failed = false;
  const current = () => !failed && isCurrent();
  const request = async (url, { method = 'GET', body = {} } = {}) => {
    if (!current()) throw new Error('Expired piano grant');
    const value = await api(url, body, method, { headers: grantHeaders(grant) });
    if (!current()) throw new Error('Expired piano grant');
    return value;
  };
  const queue = operation => {
    const result = tail.then(operation);
    tail = result.catch(error => {
      if (current()) {
        failed = true;
        invalidate?.(error);
      }
    });
    return result;
  };
  const clear = async () => {
    await request(path, { method: 'DELETE', body: { sequence: sequence + 1 } });
    sequence++;
    checkpoint = null;
  };
  const save = async (learnerId, selection, drill) => {
    if (checkpoint && checkpoint.learnerId !== learnerId) await clear();
    const next = { sessionId: grant.sessionId, sequence: sequence + 1, learnerId, studyDay, selection, drill };
    await request(path, { method: 'PUT', body: next });
    checkpoint = next;
    sequence = next.sequence;
    continuous = true;
  };
  return {
    current, observeInput: local.observe,
    request: (url, options) => queue(() => request(url, options)),
    get checkpoint() { return checkpoint; },
    get confirm() {
      return restore(checkpoint, { learnerId: checkpoint?.learnerId, studyDay, continuous }) === 'confirm';
    },
    exit: () => queue(clear),
    save: (learnerId, selection, drill = null) => queue(() => save(learnerId, selection, drill)),
    prepare: drill => queue(() => save(checkpoint.learnerId, { ...checkpoint.selection, piece: drill.scoreId }, drill)),
    finish: item => queue(async () => {
      const body = { sequence, attemptId: item.body.event.id, attempt: item.evidence, coachEvent: item.body };
      const next = await request(path + '/result', { method: 'POST', body });
      if (next?.sequence !== sequence + 1) throw new Error('Unexpected piano result');
      checkpoint = next;
      sequence = next.sequence;
    }),
    released: () => queue(async () => {
      const state = await request(path);
      // A browser that saw a new press while the GET was in flight must
      // wait for its release too. Without recorder history require a local
      // release gesture first, then let the normal arming handler mount.
      return state.inputReleased == null ? local.released() === true
        : state.inputReleased && local.released() !== false;
    }),
  };
}

// Read the recorder's all-up signal after saving. A newly opened page has an
// empty local MIDI map even when fingers or a pedal are still down.
export function useConfirmedDrill(practice, task, baseBpm, misses, runNumber) {
  const [confirmed, setConfirmed] = useState(null);
  const signature = task && JSON.stringify([task.key, task.passageId, task.skill, task.mode,
    task.tempoPercent, task.reason, task.depth, task.parent?.key, baseBpm, runNumber]);
  const launch = useMemo(() => ({ signature }), [signature]);
  useEffect(() => {
    if (!practice || !task) return undefined;
    let live = true;
    let timer;
    const waitForRelease = async () => {
      if (!live || !practice.current()) return;
      const ready = await practice.released();
      if (!live || !practice.current()) return;
      if (ready) setConfirmed(launch);
      else timer = setTimeout(() => waitForRelease().catch(() => {}), 250);
    };
    const drill = {
      scoreId: task.scoreId, revision: task.fingerprint, passage: task.passageId, hands: task.parts,
      mode: task.mode, rung: task.skill, tempoPercent: task.tempoPercent,
      bpm: baseBpm && task.tempoPercent ? Math.round(baseBpm * task.tempoPercent / 100) : null,
      countIn: task.mode === 'cued', metronome: task.mode !== 'free',
      retry: { depth: task.depth ?? 0, reason: task.reason ?? null, count: misses }, task,
    };
    practice.prepare(drill).then(waitForRelease).catch(() => {});
    return () => { live = false; clearTimeout(timer); };
    // A fresh projection of the same step must not restart a running take.
  }, [practice, launch]); // eslint-disable-line react-hooks/exhaustive-deps
  return !practice || (practice.current() && signature !== null && confirmed === launch);
}
