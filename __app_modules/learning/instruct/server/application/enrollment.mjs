import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { mayAccess } from './access.mjs';
import { checkId, fields, pinned, plansOf } from '../domain/Program.mjs';
import { adjust, createRun, editRun, entryFor, expectRevision, freeze, invariant, releaseEarly, schedule, selectedPlan, unallocatedLessons } from '../domain/Occurrence.mjs';
import { choices } from '../../portable/term.mjs';

export class Enrollment {
  constructor({ store, programs, school, providers, householdId, iam, clock, newId }) {
    Object.assign(this, { store, programs, school, providers, householdId, iam, clock, newId });
  }

  bind({ identity, householdId }) {
    const denied = () => { throw new ApplicationError('Access denied', { code: 'instruct_denied' }); };
    const access = async action => {
      const actions = action === 'assignments' ? ['instruct.assignments.read'] :
        ['instruct.enrollments.read', 'instruct.library.read', 'instruct.courses.read'];
      if (action && action !== 'assignments') actions.push('instruct.' + action + '.write');
      if (householdId !== this.householdId ||
          !await mayAccess(this.iam, identity, actions, { householdId, now: this.clock() })) denied();
    };
    const learners = () => this.school.learners(householdId);
    const checkLearner = async id => {
      checkId(id);
      if (!(await learners()).some(row => row.id === id)) denied();
    };
    const read = async (id, action) => {
      await access(action);
      checkId(id);
      const run = await this.store.read(id);
      if (!run) denied();
      await checkLearner(run.participantId);
      return run;
    };
    const save = async (action, updated, revision) => {
      const next = { ...updated, revision: revision + 1 };
      await access(action);
      await this.store.compareAndSwap(next.runId, revision, next);
      return { runId: next.runId, revision: next.revision };
    };
    const checkMaterials = async (program, entry, context = {}) => {
      const plan = entry && plansOf(program).find(value => value.id === entry.planId);
      const items = entry ? entry.rows.filter(row => row.config).map(({ slotId, config }) => ({
        provider: plan.activities.find(item => item.slotId === slotId).provider, config,
      })) : plansOf(program).flatMap(value => value.activities.flatMap(activity =>
        choices(activity).map(config => ({ provider: activity.provider, config }))));
      if (items.some(item => item.config.material)) context.catalog ??= await this.school.materials({ householdId });
      for (const { provider, config } of items) {
        const ref = config.material;
        if (this.providers.get(provider)?.(config) !== true || (ref && !context.catalog.some(value =>
          ref.owner === value.owner && ref.id === value.id && ref.revision === value.revision))) {
          throw new ApplicationError('Check the published activities and materials.', { code: 'material_unavailable' });
        }
      }
    };
    const available = async (run, entry, context) => {
      if (!entry.assignmentId || entry.state === 'completed') return entry;
      try {
        await checkMaterials(run.program, entry, context);
        return entry;
      } catch (error) {
        if (error.code !== 'material_unavailable') throw error;
        return { ...entry, state: 'waiting', reason: 'unavailable', rows: [], assignmentId: undefined };
      }
    };
    const update = (action, change) => async input => {
      const run = await read(input.runId, action);
      expectRevision(run, input.expectedRevision);
      const updated = change(run, input, identity.actor.id, this.clock());
      if (action !== 'edit') await checkMaterials(run.program, entryFor(updated, input.key, this.clock()));
      return save(action, updated, run.revision);
    };
    return {
      enroll: async ({ participantId, ref, term }) => {
        await access('enroll');
        await checkLearner(participantId);
        fields(ref, ['id', 'revision']);
        checkId(ref.id);
        const source = await this.programs.read(ref);
        invariant(!source?.retired, 'Choose a current program.');
        invariant(source?.adoptedRevision === ref.revision, 'Adopt this revision in Library before enrolling.');
        const program = pinned(source, ref.revision);
        await checkMaterials(program);
        const run = createRun({ runId: this.newId(), participantId, program, term, now: this.clock() });
        return save('enroll', run, 0);
      },
      list: async head => {
        await access();
        if (head) return { learners: [], runs: [] };
        const roster = await learners();
        const runs = (await this.store.list()).filter(run => roster.some(person => person.id === run.participantId));
        const now = this.clock();
        const context = {};
        const result = [];
        for (const run of runs) {
          const entries = [];
          for (const entry of schedule(run, now)) entries.push(await available(run, entry, context));
          result.push({ ...run, entries, unallocated: unallocatedLessons(run, entries) });
        }
        await access();
        return { learners: roster, runs: result };
      },
      assignments: async (participantId, head) => {
        await access('assignments');
        await checkLearner(participantId);
        if (head) return { participantId, assignments: [] };
        const runs = (await this.store.list()).filter(run => run.participantId === participantId);
        const assignments = [];
        const now = this.clock();
        const context = {};
        for (const run of runs) {
          const released = schedule(run, now).filter(entry => ['ready', 'launched'].includes(entry.state));
          for (const entry of released) {
            if ((await available(run, entry, context)).assignmentId) assignments.push({ ...entry, runId: run.runId, revision: run.revision });
          }
        }
        await access('assignments');
        return { participantId, assignments };
      },
      release: async (runId, key, now) => {
        const run = await read(runId);
        const entry = await available(run, entryFor(run, key, now ?? this.clock()));
        await access();
        return entry;
      },
      early: update('release', (run, input, actor, now) => releaseEarly(run, input.key, actor, now)),
      edit: update('edit', (run, input, actor, now) => editRun(run, input, now)),
      adjust: update('adjust', adjust),
      prepare: async (assignmentId, revision) => {
        const run = await read(assignmentId.split(':')[0], 'launch');
        expectRevision(run, revision);
        const entry = entryFor(run, assignmentId, this.clock());
        invariant(['ready', 'launched'].includes(entry.state), 'Assignment unavailable.');
        await checkMaterials(run.program, entry);
        return { participantId: run.participantId, plan: selectedPlan(run, entry),
          steps: entry.rows.map(({ slotId, stepKey }) => ({ slotId, stepKey })) };
      },
      launch: async (assignmentId, actor, expectedRevision) => {
        if (typeof assignmentId !== 'string' || actor?.id !== identity?.actor?.id || actor?.kind !== 'account') denied();
        const run = await read(assignmentId.split(':')[0], 'launch');
        const entry = entryFor(run, assignmentId, this.clock());
        await checkMaterials(run.program, entry);
        if (run.frozen[entry.key]) {
          await access('launch');
          return run.frozen[entry.key];
        }
        if (expectedRevision !== undefined) expectRevision(run, expectedRevision);
        const updated = freeze(run, entry.key, actor.id, this.clock());
        try {
          await save('launch', updated, run.revision);
          return updated.frozen[entry.key];
        } catch (error) {
          if (error.code !== 'enrollment_conflict') throw error;
          const latest = await read(run.runId, 'launch');
          if (latest.frozen[entry.key]) return latest.frozen[entry.key];
          throw error;
        }
      },
    };
  }
}
