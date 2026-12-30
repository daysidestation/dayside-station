import { fingerprint } from '#system/utils/canonicalJson.mjs';
import { instructionRoom } from './InstructionRoom.mjs';

function accepts(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const fields = (...allowed) => Object.keys(input).every(key => key === 'type' || allowed.includes(key));
  if (input.type === 'vote') return fields('choice') && Number.isSafeInteger(input.choice) && input.choice >= 0;
  if (input.type === 'rate') return fields('rating', 'cardId') && typeof input.cardId === 'string' &&
    ['again', 'good'].includes(input.rating);
  if (input.type === 'guided') return fields('operation', 'value') && typeof input.operation === 'string'
    && !['ask', 'play', 'close'].includes(input.operation);
  return fields() && ['open', 'close', 'reveal', 'next'].includes(input.type);
}

export function schoolInstruction({ householdId, lessons, rooms, evidence, schoolReads, schoolService, cards, guided }) {
  async function materials() {
    const units = await schoolReads?.materials?.();
    const result = [...(units ?? [])];
    for (const { id } of await lessons.list()) {
      const published = (await lessons.history(id)).at(-1);
      if (published) result.push({ unitId: 'lesson:' + id, title: 'Lesson · ' + published.objective, revision: String(published.revision) });
    }
    if (cards) result.push(...await cards.materials());
    if (guided) result.push(...await guided.materials());
    return result;
  }

  async function load({ id, revision }, learnerId) {
    if (id.startsWith('lesson:')) {
      const lesson = await lessons.getPublished(id.slice(7), Number(revision));
      if (String(lesson.revision) !== revision || lesson.beats.some(beat =>
        beat.use === 'choice@1' && new Set(beat.with.options).size !== beat.with.options.length)) return null;
      const courseId = lesson.source?.courseId ?? lesson.id;
      const adopted = /^[\w-]{1,128}$/.test(courseId) && await schoolReads?.exchange?.instructionLesson(
        { learnerId, courseId, lessonId: lesson.id }, lesson);
      if (adopted) return adopted;
      return { lesson: { ...lesson, beats: lesson.beats.map(beat => ({ ...beat, graded: false })) }, rules: [] };
    }
    // An approved curriculum unit may be a worksheet or media-only. Never
    // substitute a subset of a bank when a question cannot be polled.
    const unit = await schoolReads?.instructionUnit?.(id);
    if (!unit?.bank || unit.unitId !== id || fingerprint(unit) !== revision || !schoolService) return null;
    const bank = await schoolService.getBank(unit.bank);
    if (!bank?.items?.length || bank.items.some(item => item.type !== 'multiple_choice' ||
        !item.choices.includes(item.answer) || new Set(item.choices).size !== item.choices.length)) return null;
    const lesson = { id, revision, source: { courseId: unit.courseId }, beats: bank.items.map(item => ({
      id: item.id, use: 'choice@1', with: { prompt: item.prompt, options: item.choices },
      response: 'each', answerKey: item.choices.indexOf(item.answer), graded: false,
    })) };
    // A curriculum bank supplies answer keys for practice. Only a published
    // lesson with an adopted School mapping above can supply grading rules.
    return { lesson, rules: [] };
  }

  const room = instructionRoom({ householdId, rooms, evidence, load, exchange: schoolReads?.exchange });
  const runner = material => material.id.startsWith('cards:') ? cards : material.id.startsWith('guided:') ? guided : room;
  const supported = async operation => {
    try { return await operation(); }
    catch (error) {
      if ([400, 403, 409].includes(error.status) || ['lesson_missing', 'lesson_invalid'].includes(error.code)) return null;
      throw error;
    }
  };
  return {
    teaching: config => config?.material?.id?.startsWith('guided:') ? ['demonstrate', 'your-turn', 'watch', 'clear'] : [],
    preview(input, config, turn) {
      if (turn !== 'demonstrator' || input?.type !== 'guided' || !accepts(input)) return null;
      const { operation, value } = input;
      if (!['answer', 'continue', 'inventory', 'hint', 'retry', 'next'].includes(operation)) return null;
      const scalar = item => Number.isFinite(item) || (typeof item === 'string' && item.length <= 256);
      if (value != null && !scalar(value) && !(Array.isArray(value) && value.length <= 32 && value.every(scalar))) return null;
      return { operation, value };
    },
    materials, lookupOutcome: room.lookupOutcome, accepts,
    validate: (config, mode) => config?.material?.owner === 'school' && ['supervised', 'instructor-led'].includes(mode),
    preflight: async ({ material }, participantId) => supported(async () => {
      const native = runner(material);
      if (native !== room) return native?.available(material, participantId);
      const resolved = await load(material, participantId);
      return resolved && { nativeRevision: fingerprint(resolved) };
    }),
    // Whoever directs the lesson acts, and only the learner's own account acts as the learner.
    open: (snapshot, { participantId, profileId, actorId }) => ({ snapshot, participantId,
      ...(profileId !== participantId && { enteredBy: actorId }), native: runner(snapshot.config.material) }),
    async dispatch(handle, command) {
      if (command.turn === 'demonstrator') return { status: 'denied' };
      const { snapshot, participantId, native, enteredBy } = handle;
      const result = await supported(() => native.dispatch(snapshot, participantId, { ...command, enteredBy }));
      if (!result) return { status: 'conflict' };
      if (result.resumeRef) handle.snapshot = { ...snapshot, resumeRef: result.resumeRef };
      return result;
    },
    close(handle) { handle.native = null; },
    async project(snapshot, { participantId }) {
      return await supported(() => runner(snapshot.config.material).project(snapshot, participantId)) ?? { kind: 'unavailable' };
    },
    reconcile: (key, snapshot, { participantId }, current) =>
      runner(snapshot.config.material).reconcile(key, snapshot, participantId, current),
  };
}
