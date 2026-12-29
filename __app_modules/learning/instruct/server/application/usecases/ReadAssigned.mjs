import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { schedule } from '../../domain/Occurrence.mjs';
import { plansOf, checkId } from '../../domain/Program.mjs';

const deny = () => { throw new ApplicationError('Access denied', { code: 'instruct_denied' }); };
const visible = ['identify', 'enrollment'];

// Cross-discipline runs have no single authority for whole-course counts.
export function targetFor(householdId, run) {
  const disciplines = new Set(plansOf(run.program).flatMap(plan =>
    plan.activities.map(activity => activity.provider.split('.')[0])));
  if (disciplines.size !== 1) return null;
  return { householdId, resourceId: run.runId, participantId: run.participantId, discipline: [...disciplines][0] };
}

export class ReadAssigned {
  constructor({ access, school, store, sessions, householdId, clock }) {
    Object.assign(this, { access, school, store, sessions, householdId, clock });
  }

  async observation(identity, session, write = false) {
    if (!session?.assignmentId || session.state === 'completed' || session.householdId !== this.householdId) return false;
    const run = await this.store.read(session.assignmentId.split(':')[0]);
    if (!run || run.participantId !== session.participantId || !run.frozen[session.assignmentId]
        || run.completedKeys.includes(session.assignmentId)) return false;
    const target = targetFor(this.householdId, run);
    if (!target || !session.plan.activities.every(activity => activity.provider.split('.')[0] === target.discipline)) return false;
    if (write && (session.mode === 'independent' || !session.plan.activities.every(item => item.provider === 'instruct.prompt'))) return false;
    const actions = [...visible, 'activity', ...(write ? ['direct'] : [])];
    const permitted = async () => (await this.access.resolveInstructionAccess(identity, actions, target, session)).effect === 'allow';
    if (!await permitted()) return false;
    const learners = await this.school.learners(this.householdId);
    if (!learners.some(row => row.id === target.participantId)) return false;
    return permitted();
  }

  bind({ identity, householdId }) {
    const assessment = async ({ participantId, runId }) => {
      checkId(participantId);
      checkId(runId);
      if (householdId !== this.householdId || !await this.access.mayCheckGrade(identity, participantId, runId)) deny();
      const run = await this.store.read(runId);
      if (!run || run.participantId !== participantId) deny();
      const target = targetFor(householdId, run);
      if (!target || !(await this.school.learners(householdId)).some(row => row.id === participantId)) deny();
      if ((await this.access.resolveInstructionAccess(identity, 'grade', target)).effect !== 'allow') deny();
      return { canGrade: true };
    };
    return { assessment, list: async ({ participantId, runId }, head) => {
      if (householdId !== this.householdId) deny();
      if (participantId !== undefined) checkId(participantId);
      if (runId !== undefined) checkId(runId);
      const admission = await this.access.assigned(identity);
      if (!admission) deny();
      const courses = [];
      let learners, sessions;
      for (const run of await this.store.list()) {
        if ((participantId && run.participantId !== participantId) || (runId && run.runId !== runId)) continue;
        const target = targetFor(householdId, run);
        if (!target || !admission.permits(visible, target)) continue;
        learners ??= await this.school.learners(householdId);
        const person = learners.find(row => row.id === run.participantId);
        if (!person) continue;
        const course = { runId: run.runId, participantId: person.id, name: person.name || person.id,
          discipline: target.discipline, title: run.program.title };
        const entries = schedule(run, this.clock()).filter(entry => entry.planId && entry.reason !== 'skipped');
        if (admission.permits([...visible, 'schedule'], target)) {
          course.entries = entries.map(entry => ({ title: entry.title, date: entry.effectiveDate ?? null }));
        }
        if (admission.permits([...visible, 'progress'], target)) {
          course.progress = { completed: entries.filter(entry => entry.state === 'completed').length, total: entries.length };
        }
        if (admission.mayObserve) {
          sessions ??= await this.sessions.list();
          const session = sessions.find(row => row.householdId === householdId && row.participantId === person.id
            && row.state !== 'completed' && row.assignmentId && Object.hasOwn(run.frozen, row.assignmentId));
          if (session && admission.permits([...visible, 'activity'], { ...target, sessionId: session.sessionId })) {
            course.sessionId = session.sessionId;
          }
        }
        courses.push(course);
      }
      if ((!courses.length && (participantId || runId)) || !await admission.current()) deny();
      return { courses: head ? [] : courses };
    } };
  }
}
