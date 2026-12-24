import { denyRecording, isRecordingId } from './RecordingGrantStore.mjs';

function parseCatalog(text) {
  const catalog = JSON.parse(text);
  if (catalog?.version !== 1 || !Array.isArray(catalog.programs)
    || !catalog.programs.every(program => isRecordingId(program?.id) && typeof program.title === 'string' && program.title
      && Number.isFinite(program.durationSeconds) && program.durationSeconds > 0 && typeof program.approved === 'boolean')
    || new Set(catalog.programs.map(({ id }) => id)).size !== catalog.programs.length) {
    throw new Error('Invalid recording program catalog');
  }
  return catalog.programs;
}

/**
 * Programs an operator may film. The operator reviews one program for one take
 * and affirms the digest of that review. Any edit to the program, a new
 * generation or another take name needs a new review.
 */
export function createRecordingPrograms({ readCatalog, digest, workspace, participantId }) {
  function find(programId) {
    const program = parseCatalog(readCatalog()).find(({ id }) => id === programId);
    return program?.approved ? program : null;
  }

  const reportDigest = (scope, takeId, program) => digest(JSON.stringify([
    scope.instanceId, scope.generation, takeId, participantId, program.id, program.title, program.durationSeconds,
  ]));

  return Object.freeze({
    validateCatalog: parseCatalog,
    list: () => parseCatalog(readCatalog()).map(({ id, title, durationSeconds, approved }) => ({ id, title, durationSeconds, approved })),

    reviewPresentation(scope, { generation, takeId, programId } = {}) {
      workspace.assertAuthorizedScope(scope);
      if (generation !== scope.generation) denyRecording('STALE_GENERATION');
      if (!isRecordingId(takeId)) denyRecording('INVALID_RECORDING_SELECTION');
      const program = find(programId);
      if (!program) return { ready: false };
      return { ready: true, participantId, generation, takeId, programId,
        program: { title: program.title, durationSeconds: program.durationSeconds },
        confirmation: { reportDigest: reportDigest(scope, takeId, program) } };
    },

    /** The approved program for this selection, or null. */
    readApproved(scope, { takeId, programId, presentationConfirmation }) {
      const program = find(programId);
      if (!program || presentationConfirmation?.affirmed !== true
        || presentationConfirmation.reportDigest !== reportDigest(scope, takeId, program)) return null;
      return { title: program.title, durationSeconds: program.durationSeconds };
    },
  });
}
