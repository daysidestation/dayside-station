import { checkMaterials as verifyMaterials } from './materials.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { mayAccess } from './access.mjs';
import { checkId, fields, pinned, plansOf } from '../domain/Program.mjs';
import { adjust, createRun, editRun, entryFor, expectRevision, freeze, invariant, releaseEarly, schedule, selectedPlan, unallocatedLessons } from '../domain/Occurrence.mjs';
import { choices } from '../../portable/term.mjs';

export function hostActivities(plan, host) {
  return plan.activities.filter(activity => activity.provider.startsWith(host + '.')
    || (host === 'school' && activity.provider === 'instruct.prompt'));
}

export class Enrollment {
  constructor({ store, programs, school, providers, activities, householdId, iam, clock, newId }) {
    Object.assign(this, { store, programs, school, providers, activities, householdId, iam, clock, newId });
  }

  bind({ identity, householdId, assignmentId: ownAssignment }) {
    const denied = () => { throw new ApplicationError('Access denied', { code: 'instruct_denied' }); };
    const access = async action => {
      const actions = action === 'assignments' || (action === 'launch' && ownAssignment) ? ['instruct.assignments.read'] :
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
      if (ownAssignment && (id !== ownAssignment.split(':')[0] ||
          run.participantId !== (identity.membership.storageKey ?? identity.membership.personId))) denied();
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
      await verifyMaterials(this, identity, items, context);
    };
    // Schedule and Live launch the same occurrence. Capture native content
    // once alongside the selected step, even if a provider reuses a catalog ID.
    const nativeVersions = async (run, entry, onlySlot) => {
      const versions = new Map();
      for (const { slotId, provider, config } of selectedPlan(run, entry).activities) {
        if (onlySlot !== undefined && slotId !== onlySlot) continue;
        const activity = this.activities?.get(provider);
        if (!activity?.preflight) continue;
        const check = await activity.preflight(config, run.participantId);
        if (!check) {
          throw new ApplicationError('This activity cannot run here. Try a local prompt instead.', { code: 'material_unavailable' });
        }
        if (typeof check.nativeRevision === 'string') versions.set(slotId, check.nativeRevision);
      }
      return versions;
    };
    const verifyVersions = (entry, versions) => {
      invariant(entry.rows.every(row => row.nativeRevision === versions.get(row.slotId)),
        'Activity changed since launch. Select the original material.');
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
      if (action !== 'edit') {
        const entry = entryFor(updated, input.key, this.clock());
        await checkMaterials(run.program, entry);
        if (action === 'adjust') {
          const versions = await nativeVersions(run, entry, input.slotId);
          if (versions.has(input.slotId)) updated.adjustments.at(-1).nativeRevision = versions.get(input.slotId);
        }
      }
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
      assignments: async (participantId, head, host, includeContinuations) => {
        if (host !== undefined) {
          if (!['school', 'piano', 'fitness'].includes(host) || participantId !== undefined) denied();
          participantId = identity.membership?.storageKey ?? identity.membership?.personId;
          if (!participantId) denied();
        }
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
            if (host && !hostActivities(selectedPlan(run, entry), host).length) continue;
            if ((await available(run, entry, context)).assignmentId) {
              // Native launchers need a link and date, never the other hosts'
              // content or the instructor's preparation.
              assignments.push({ ...entry, ...(host && { rows: [] }), runId: run.runId, revision: run.revision });
            }
          }
        }
        if (host && assignments.length) await includeContinuations(assignments);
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
      withRevision: (assignmentId, revision, consume) =>
        this.store.withRevision(assignmentId.split(':')[0], revision, consume),
      continuation: async ({ assignmentId, participantId, cursor, runs, plan }) => {
        const run = await read(assignmentId.split(':')[0], 'launch');
        const entry = entryFor(run, assignmentId, this.clock());
        const step = runs[cursor.activity];
        const row = entry.rows.find(item => item.slotId === step.slotId);
        if (run.participantId !== participantId || entry.state !== 'launched'
            || run.program.revision !== plan.revision || !row?.config || row.stepKey !== step.stepKey
            || row.nativeRevision !== step.nativeRevision) return null;
        await checkMaterials(run.program, entry);
        await access('launch');
        return run.revision;
      },
      prepare: async (assignmentId, revision) => {
        const run = await read(assignmentId.split(':')[0], 'launch');
        expectRevision(run, revision);
        const entry = entryFor(run, assignmentId, this.clock());
        invariant(['ready', 'launched'].includes(entry.state), 'Assignment unavailable.');
        await checkMaterials(run.program, entry);
        return { participantId: run.participantId, plan: selectedPlan(run, entry),
          steps: entry.rows.map(({ slotId, stepKey, nativeRevision }) => ({
            slotId, stepKey, ...(nativeRevision !== undefined && { nativeRevision }),
          })) };
      },
      launch: async (assignmentId, actor, expectedRevision) => {
        if (typeof assignmentId !== 'string' || actor?.id !== identity?.actor?.id || actor?.kind !== 'account') denied();
        const run = await read(assignmentId.split(':')[0], 'launch');
        const entry = entryFor(run, assignmentId, this.clock());
        await checkMaterials(run.program, entry);
        invariant(entry.state === 'ready' || run.frozen[entry.key], 'Assignment is not ready to launch.');
        const versions = await nativeVersions(run, entry);
        if (run.frozen[entry.key]) {
          verifyVersions(entry, versions);
          await access('launch');
          return run.frozen[entry.key];
        }
        if (expectedRevision !== undefined) expectRevision(run, expectedRevision);
        const updated = freeze(run, entry.key, actor.id, this.clock(), versions);
        try {
          await save('launch', updated, run.revision);
          return updated.frozen[entry.key];
        } catch (error) {
          if (error.code !== 'enrollment_conflict') throw error;
          const latest = await read(run.runId, 'launch');
          const winner = latest.frozen[entry.key];
          if (winner?.launchRevision === run.revision + 1) {
            verifyVersions(winner, versions);
            return winner;
          }
          throw error;
        }
      },
    };
  }
}
