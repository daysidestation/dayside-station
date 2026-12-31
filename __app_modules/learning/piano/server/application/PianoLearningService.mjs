import {
  LEARNING_PROGRAM_SOURCES,
  buildLearningPrograms,
  buildLearningSummary,
  normalizeRequirement,
  requirementEvidence,
} from "../../portable/music/learningPrograms.mjs";
import {
  InvalidInputError,
  MissingResourceError,
  StateConflictError,
} from "#apps/common/errors/SemanticErrors.mjs";

/**
 * The whole history is scanned as the store's shared, frozen records (no clone
 * per record — School's plan projection asks this several times per board
 * refresh); only the attempts that satisfied the requirement are copied out,
 * so a caller still owns what it is handed.
 */
function ownedEvidence(evidence) {
  return evidence?.attempts ? { ...evidence, attempts: structuredClone(evidence.attempts) } : evidence;
}

export class PianoLearningService {
  #built = null;

  constructor({ exerciseBank, attemptStore, learningStore, studioDatastore = null, teacherGate = null, logger = console } = {}) {
    if (!exerciseBank || !attemptStore || !learningStore) throw new Error('PianoLearningService requires bank, attempts, and learning store');
    this.exerciseBank = exerciseBank;
    this.attemptStore = attemptStore;
    this.learningStore = learningStore;
    this.studioDatastore = studioDatastore;
    this.teacherGate = teacherGate;
    this.logger = logger;
  }

  /**
   * Built again only when the bank's seeds change: building them expands every
   * seed (~0.3 s), and each summary asks. Shared, so read them only.
   */
  programs() {
    const revision = this.exerciseBank.revision?.(LEARNING_PROGRAM_SOURCES);
    if (revision === undefined) return buildLearningPrograms(this.exerciseBank);
    if (this.#built?.revision !== revision) this.#built = { revision, programs: buildLearningPrograms(this.exerciseBank) };
    return this.#built.programs;
  }

  program(programId) {
    return this.programs().find((program) => program.id === programId) ?? null;
  }

  /**
   * The learner's summary for a request. The first one after a start reads the
   * whole attempt history, so that is read in portions first: other requests
   * are answered in between (it held the server 3.1 s on 2026-12-30).
   */
  async summaryFor(userId) {
    if (userId !== 'guest') await this.attemptStore.readAhead?.(userId);
    return this.summary(userId);
  }

  summary(userId) {
    const guest = userId === 'guest';
    const attempts = guest ? [] : this.attemptStore.list(userId, { limit: 5000, shared: true });
    const enrollments = guest ? [] : this.learningStore.getEnrollments(userId);
    const assignment = guest ? null : this.learningStore.getAssignment(userId);
    const legacyProgress = guest ? null : this.studioDatastore?.getProgress?.(userId);
    const summary = buildLearningSummary({ programs: this.programs(), attempts, enrollments, assignment, legacyProgress });
    const pending = guest ? [] : this.learningStore.getPendingCheckpoints(userId)
      .filter((checkpoint) => !requirementEvidence(attempts, checkpoint.requirement).passed);
    if (pending.length) {
      const checkpoint = pending[0];
      summary.next_up = {
        type: 'video-checkpoint',
        title: checkpoint.title ?? 'Lesson checkpoint',
        course_title: checkpoint.courseTitle ?? null,
        requirement: checkpoint.requirement,
        return_to: checkpoint.returnTo ?? null,
      };
    }
    summary.pending_checkpoints = pending;
    return summary;
  }

  enroll(userId, programId) {
    if (!this.program(programId)) throw new MissingResourceError('Unknown piano program', { code: null });
    return this.learningStore.enroll(userId, programId);
  }

  unenroll(userId, programId) {
    const assignment = this.learningStore.getAssignment(userId);
    if ((assignment?.programs ?? []).includes(programId)) {
      throw new StateConflictError('A required program cannot be removed by the learner.', { code: null });
    }
    return this.learningStore.unenroll(userId, programId);
  }

  assignment(userId) {
    return this.learningStore.getAssignment(userId);
  }

  putAssignment({ learnerId, programs, assignedBy, pin, baseUpdatedAt }) {
    this.teacherGate?.assert({
      userId: assignedBy, pin, action: 'piano.program-assignments.put', context: { learnerId },
    });
    const known = new Set(this.programs().map((program) => program.id));
    const ghosts = (programs ?? []).filter((id) => !known.has(id));
    if (ghosts.length) throw new InvalidInputError(`Unknown piano program: ${ghosts.join(', ')}`, { code: null });
    const record = this.learningStore.putAssignment({ learnerId, programs, assignedBy, baseUpdatedAt });
    this.logger.info?.('piano.program-assignment.updated', { learnerId, assignedBy, programs: programs.length });
    return record;
  }

  requirementStatus(userId, requirementInput) {
    const requirement = normalizeRequirement(requirementInput);
    if (!requirement || userId === 'guest') return { passed: false, passes: 0, required_passes: requirement?.required_passes ?? 1 };
    return ownedEvidence(requirementEvidence(this.attemptStore.list(userId, {
      limit: 5000, exerciseId: requirement.exercise_id, shared: true,
    }), requirement));
  }

  /** Await before `requirementStatuses`: loads a history nobody has read yet without holding the server. */
  async readAhead(userId, requirementInputs = []) {
    if (userId === 'guest' || !requirementInputs.some((input) => normalizeRequirement(input))) return;
    await this.attemptStore.readAhead?.(userId);
  }

  requirementStatuses(userId, requirementInputs = []) {
    const requirements = requirementInputs.map(normalizeRequirement);
    // Most courses ask for nothing here; the learner's whole history is not read for them.
    if (!requirements.some(Boolean)) return requirements.map(() => ({ passed: false, passes: 0, required_passes: 1 }));
    if (userId === 'guest') return requirements.map((requirement) => ({
      passed: false, passes: 0, required_passes: requirement?.required_passes ?? 1,
    }));
    const attempts = this.attemptStore.list(userId, { limit: 5000, shared: true });
    return requirements.map((requirement) => (
      requirement ? ownedEvidence(requirementEvidence(attempts, requirement)) : { passed: false, passes: 0, required_passes: 1 }
    ));
  }

  rememberCheckpoint(userId, checkpoint) {
    const requirement = normalizeRequirement(checkpoint?.requirement);
    if (!requirement) throw new InvalidInputError('Invalid exercise checkpoint', { code: null });
    return this.learningStore.putPendingCheckpoint(userId, { ...checkpoint, requirement });
  }
}

export default PianoLearningService;
