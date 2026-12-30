import { fingerprint } from '#system/utils/canonicalJson.mjs';
import { accepts, advance, evaluate, position } from '../domain/instruction.mjs';
import { readMaterial, eventsFor, maxPresses } from '../../portable/music/instruction.mjs';
import { libraryScoreLocalPath } from '../../portable/music/practiceKey.mjs';

const attemptId = key => 'piano-' + fingerprint(key);
const conflict = { status: 'conflict' };
const unavailable = { kind: 'unavailable' };
const allowedId = id => typeof id === 'string' && id.length <= 160 && libraryScoreLocalPath(id)
  && !/[\\\x00-\x1f]/.test(id) && /\.(musicxml|mxl)$/i.test(id);

export function instructionScores({ sheetMusicAdminService: library, pianoScoreReader: reader }) {
  const list = async () => (await library?.scoreFiles() ?? []).filter(row => !row.error && allowedId(row.id));
  return {
    async catalog() {
      const rows = await list();
      return { scores: rows.map(({ id, title, file }) => ({ id, title: title || file || id })),
        folders: await library?.uploadFolders() ?? [] };
    },
    async read(id) {
      if (!reader || !allowedId(id) || !(await list()).some(item => item.id === id)) return null;
      try {
        const { xml, contentSha256 } = await reader.read(id);
        return { id, revision: contentSha256, xml };
      } catch (error) {
        if (error.code === 'SCORE_NOT_FOUND') return null;
        throw error;
      }
    },
    upload: (input, authorizeWrite) => library?.upload(input, authorizeWrite),
  };
}

export function pianoInstruction({ householdId, scores, pianoAttemptStore: attempts, provider }) {
  const material = config => {
    const item = readMaterial(config?.material);
    return item && Boolean(item.scale) === (provider === 'piano.exercise') ? item : null;
  };
  async function prepare(config) {
    const item = material(config);
    if (!item || !attempts) return null;
    const score = item.scale ? null : await scores.read(item.id);
    if (!item.scale && score?.revision !== item.revision) return null;
    const events = eventsFor(item, score?.xml);
    const total = events.reduce((n, event) => n + event.notes.length, 0);
    if (!total || total > maxPresses) return null;
    return { events, nativeRevision: fingerprint({ material: config.material, events }) };
  }
  const record = async (participantId, id) => {
    const attempt = await attempts.get(participantId, id);
    if (!attempt || attempt.voided || attempt.user_id !== participantId || attempt.attempt_id !== id
      || attempt.trust_source !== 'instruct-midi' || attempt.context?.householdId !== householdId
      || attempt.context.provider !== provider) return null;
    return attempt;
  };
  function receipt(snapshot, state, id) {
    return { status: 'accepted', revision: (snapshot.providerRevision ?? 0) + 1,
      resumeRef: [state.stage, state.attempts, state.last, state.take].join(':'),
      ...(id && { attemptId: id, receiptId: id }) };
  }
  return {
    teaching: () => ['demonstrate', 'your-turn', 'watch', 'clear'],
    preview: input => input?.type === 'preview' && Number.isInteger(input.midi) && input.midi >= 0 && input.midi <= 127
      ? { midi: input.midi } : null,
    accepts: input => input?.type !== 'demo' && accepts(input),
    validate: (config, mode) => Boolean(material(config)) && ['supervised', 'instructor-led'].includes(mode),
    preflight: async config => {
      const result = await prepare(config);
      return result && { nativeRevision: result.nativeRevision };
    },
    open: (snapshot, { participantId, actorId }) => ({ snapshot, participantId, actorId, closed: false }),
    close(handle) { handle.closed = true; },
    async project(snapshot, { participantId }) {
      const item = material(snapshot.config);
      const state = position(snapshot);
      if (!item || !state) return unavailable;
      const last = state.last && await record(participantId, state.last);
      return { ...item, stage: state.stage, attempts: state.attempts, tempo: snapshot.config.tempo ?? 80,
        revisionNumber: snapshot.providerRevision, take: state.take,
        ...(last && { result: { passed: last.verdict.passed, matched: last.diagnostics.matched_notes,
          expected: last.diagnostics.expected_notes, wrong: last.diagnostics.wrong_notes } }) };
    },
    async dispatch(handle, command) {
      if (command.turn === 'demonstrator') return { status: 'denied' };
      const { snapshot, participantId } = handle;
      const { action, input, current, idempotencyKey, expectedRevision } = command;
      const state = position(snapshot);
      if (!state || snapshot.providerRevision !== expectedRevision || handle.closed || !current()) return conflict;
      const id = action === 'activity' && input?.type === 'check' && attemptId(idempotencyKey);
      const next = advance(state, action, input, id);
      if (!next) return conflict;
      if (id) {
        const prepared = await prepare(snapshot.config);
        if (!prepared || snapshot.nativeRevision !== prepared.nativeRevision) return conflict;
        const evidence = evaluate(prepared.events, input.notes);
        const { assignmentId: key, slotId, stepKey, activityRevision, progression, config } = snapshot;
        if (command.authorized && !await command.authorized()) return { status: 'denied' };
        if (!key || !stepKey || handle.closed || !current()) return conflict;
        const saved = await attempts.save(participantId, {
          attempt_id: id, activity_id: provider, purpose: 'practice', trust_source: 'instruct-midi',
          context: { mode: 'free', householdId, actorId: handle.actorId, provider, key, slotId, stepKey, activityRevision,
            attendance: progression === 'attendance', material: config.material }, ...evidence,
        });
        if (saved.voided) return conflict;
      }
      const result = receipt(snapshot, next, id);
      handle.snapshot = { ...snapshot, resumeRef: result.resumeRef, providerRevision: result.revision };
      return result;
    },
    async reconcile(key, snapshot, { participantId }, current) {
      const id = attemptId(key);
      const attempt = await record(participantId, id);
      if (!current()) return null;
      if (!attempt) return { cancelled: true };
      const state = position(snapshot);
      if (!state || attempt.context.key !== snapshot.assignmentId || attempt.context.stepKey !== snapshot.stepKey) return null;
      return receipt(snapshot, { ...state, stage: 'decision', attempts: state.attempts + 1, last: id }, id);
    },
    async lookupOutcome({ receiptId }, { participantId }) {
      const attempt = await record(participantId, receiptId);
      if (!attempt) return null;
      const { key, slotId, stepKey, activityRevision, attendance } = attempt.context;
      return { provider, receiptId, attemptId: receiptId, participantId, runId: key.split(':')[0],
        key, slotId, stepKey, activityRevision, eligible: true, source: 'participant',
        status: attendance ? 'attended' : attempt.verdict.passed ? 'passed' : 'failed' };
    },
  };
}
