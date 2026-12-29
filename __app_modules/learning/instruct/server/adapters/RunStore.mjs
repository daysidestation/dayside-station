import { dirname } from 'node:path';
import * as FileIO from '#system/utils/FileIO.mjs';
import { acquireExclusiveFileLock } from '#system/utils/exclusiveFileLock.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { canonical } from '#system/utils/canonicalJson.mjs';
import { IRunStore } from '../application/ports/IRunStore.mjs';
import { expectRevision, invariant, validateRun } from '../domain/Occurrence.mjs';
import { replay, uniqueEvidence } from '../domain/Progression.mjs';

function validate(run) {
  validateRun(run);
  if (!run.decisions?.length) return;
  const restored = replay(run);
  for (const field of ['decisions', 'cursors', 'completedKeys', 'completedPlans']) {
    invariant(canonical(restored[field]) === canonical(run[field]), 'Inconsistent decision history.');
  }
}

export class RunStore extends IRunStore {
  constructor({ path, io = FileIO, lock = acquireExclusiveFileLock }) {
    super();
    Object.assign(this, { path, io, lock });
  }

  async list() {
    if (!this.path) throw new InfrastructureError('Enrollment storage not configured');
    let raw;
    try {
      raw = this.io.readTextFromPath(this.path);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw new InfrastructureError('Enrollments unreadable', { cause: error });
    }
    try {
      const runs = JSON.parse(raw);
      // The same bytes are replayed and checked once, not on every read.
      if (raw !== this.checked) {
        runs.forEach(validate);
        uniqueEvidence(runs);
        if (new Set(runs.map(run => run.runId)).size !== runs.length) throw new Error('Duplicate enrollment');
        this.checked = raw;
      }
      return runs;
    } catch (error) {
      throw new InfrastructureError('Enrollments corrupted', { cause: error });
    }
  }

  async read(runId) {
    return (await this.list()).find(run => run.runId === runId) ?? null;
  }

  async #locked(update) {
    let held;
    try {
      this.io.ensureDir(dirname(this.path));
      held = await this.lock(this.path + '.lock');
      return update(await this.list());
    } finally {
      await held?.release();
    }
  }

  async withRevision(runId, expectedRevision, consume) {
    return this.#locked(runs => {
      const run = runs.find(item => item.runId === runId);
      return run && run.revision === expectedRevision ? consume() : null;
    });
  }

  async compareAndSwap(runId, expectedRevision, next) {
    return this.#locked(runs => {
      const index = runs.findIndex(run => run.runId === runId);
      const prior = runs[index];
      expectRevision(prior, expectedRevision);
      validate(next);
      invariant(next.runId === runId && next.revision === expectedRevision + 1, 'Incorrect enrollment revision');
      if (prior) {
        const priorDecisions = prior.decisions ?? [];
        const decisions = next.decisions ?? [];
        invariant(decisions.length <= priorDecisions.length + 1
          && canonical(priorDecisions) === canonical(decisions.slice(0, priorDecisions.length))
          && (decisions.length === priorDecisions.length ? canonical(next.cursors) === canonical(prior.cursors)
            && canonical(next.completedKeys) === canonical(prior.completedKeys)
            && canonical(next.completedPlans) === canonical(prior.completedPlans)
            : decisions.at(-1).revision === next.revision), 'Cannot change decision history.');
        invariant(next.participantId === prior.participantId && canonical(next.program) === canonical(prior.program)
          && Object.entries(prior.frozen).every(([key, value]) => next.frozen[key] && canonical(value) === canonical(next.frozen[key]))
          && canonical(prior.adjustments) === canonical(next.adjustments.slice(0, prior.adjustments.length)),
        'Cannot change enrollment history');
      } else {
        invariant(!runs.some(run => run.participantId === next.participantId && run.program.id === next.program.id
          && canonical(run.term.calendar) === canonical(next.term.calendar) && canonical(run.term.range) === canonical(next.term.range)),
        'This learner is already enrolled for that term.');
      }
      runs[index < 0 ? runs.length : index] = next;
      uniqueEvidence(runs);
      this.io.writeFileAtomic(this.path, JSON.stringify(runs), { preserveMode: true });
    }).catch(error => {
      if (error.code === 'enrollment_conflict' || error instanceof InfrastructureError) throw error;
      throw new InfrastructureError('Enrollment write failed', { cause: error });
    });
  }
}
