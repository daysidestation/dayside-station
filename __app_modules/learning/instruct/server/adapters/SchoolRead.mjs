import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { ISchoolRead } from '../application/ports/ISchoolRead.mjs';

export class SchoolRead extends ISchoolRead {
  constructor({ householdId, directory, completion, studyDay, gradeChanges, materials, courses, getTeacherToday, getTeachers, learnerOversight, appointments }) {
    super();
    Object.assign(this, { householdId, directory, completion, studyDay, gradeChanges, readMaterials: materials, courseOverview: courses, getTeacherToday, getTeachers, learnerOversight, appointments });
  }

  async learners(householdId) {
    if (!householdId || householdId !== this.householdId) throw new InfrastructureError('School household mismatch');
    if (!this.directory) throw new InfrastructureError('School unavailable');
    return this.directory.listLearners();
  }

  async corrections(householdId) {
    if (!this.gradeChanges) return;
    const roster = new Map((await this.learners(householdId)).map(row => [row.id, row.name || row.id]));
    if (!roster.size) return [];
    const changes = await this.gradeChanges([...roster.keys()]);
    return changes.filter(row => roster.has(row.learnerId)).map(({ learnerId, sessionId, unitId, studyDay }) =>
      ({ participantId: learnerId, name: roster.get(learnerId), sessionId, unitId, studyDay }));
  }

  async materials({ householdId }) {
    if (!householdId || householdId !== this.householdId || !this.directory || !this.readMaterials) {
      throw new InfrastructureError('Curriculum unavailable');
    }
    const units = await this.readMaterials();
    if (!Array.isArray(units) || units.some(unit =>
      [unit?.unitId, unit?.revision, unit?.title].some(field => typeof field !== 'string' || !field.trim()))
      || new Set(units.map(unit => unit.unitId)).size !== units.length) throw new InfrastructureError('Invalid curriculum');
    return units.map(({ unitId, title, revision }) => ({ owner: 'school', id: unitId, title, revision }));
  }

  async courses({ householdId }) {
    const learners = await this.learners(householdId);
    if (!this.courseOverview) throw new InfrastructureError('School unavailable');
    const courses = await this.courseOverview(learners.map(({ id, name }) => ({ id, name })));
    if (!Array.isArray(courses)) throw new InfrastructureError('Curriculum unavailable');
    return { courses };
  }

  async progress(learnerId, day, today) {
    // Today must use the live projection. Replay would change the verdict.
    const result = await this.completion?.execute(day === today ? { learnerId } : { learnerId, studyDay: day });
    return result?.learnerId === learnerId && result.studyDate === day ? result : null;
  }

  async today({ householdId, now }) {
    const learners = await this.learners(householdId);
    const studyDay = this.studyDay(now);
    const digest = learners.length ? await this.getTeacherToday?.execute({ version: 'v2' }) : null;
    const roster = await Promise.all(learners.map(async ({ id, name }) => {
      const progress = await this.progress(id, studyDay, studyDay);
      const row = digest?.studyDay === studyDay ? digest.learners.find(item => item.learnerId === id) : null;
      const subjects = progress?.sections?.filter(section => section.state === 'obligated')
        .map(section => section.subject).filter(Boolean) ?? [];
      const sections = progress?.sections?.filter(section => ['served', 'obligated'].includes(section.state));
      const measured = sections?.length && ['complete', 'incomplete'].includes(progress.state);
      return {
        ...(measured && { completed: sections.filter(section => section.state === 'served').length, total: sections.length }),
        id, name: name || id, state: progress?.state ?? null, subjects,
        reviewCount: row?.pendingReview ?? null,
        stuck: (row?.attention ?? []).filter(item => item.learnerId === id)
          .map(item => {
            const session = row.sessions?.find(entry => entry.sessionId === item.sessionId && entry.learnerId === id);
            return { sessionId: item.sessionId, title: item.unitTitle || session?.lessonTitle || 'a lesson',
              ...(session?.posterUrl && { posterUrl: session.posterUrl }) };
          }),
      };
    }));
    const appointments = await this.appointments?.({ householdId, days: [studyDay] }) ?? null;
    return { studyDay, roster, appointments };
  }

  async person({ householdId, participantId, studyDay, days, now }) {
    const learners = await this.learners(householdId);
    if (!learners.some(row => row.id === participantId)) return null;
    const today = this.studyDay(now);
    const learnerId = participantId;
    const [record, teachers, appointments, week] = await Promise.all([
      this.learnerOversight?.(learnerId),
      this.getTeachers?.execute(),
      this.appointments?.({ householdId, learnerId, days }),
      Promise.all(days.map(async day => ({
        day, state: (await this.progress(learnerId, day, today))?.state ?? null,
      }))),
    ]);
    if (record && record.learnerId !== learnerId) throw new InfrastructureError('School learner mismatch');
    const names = new Map(teachers?.teachers.map(row => [row.id, row.name]));
    const entry = (at, by, text) => ({
      day: at && Number.isFinite(Date.parse(at)) ? this.studyDay(Date.parse(at)) : null,
      by: names.get(by) ?? 'Teacher', text,
    });
    const feedback = record?.feedback.map(({ gradedAt, gradedBy, note, verdict }) =>
      entry(gradedAt, gradedBy, note || ('Marked ' + verdict))) ?? null;
    const interventions = (record?.attestations ?? []).map(({ at, attestedBy, reason }) =>
      entry(at, attestedBy, reason || 'Confirmed work'));
    for (const change of record?.assignments ?? []) {
      interventions.push(entry(change.at, change.by, 'Updated enrollment to ' + change.count + (change.count === 1 ? ' course' : ' courses')));
    }
    interventions.sort((a, b) => (b.day || '').localeCompare(a.day || ''));
    return { participantId, studyDay, week, instructors: [...names].map(([id, name]) => ({ id, name })), appointments: appointments ?? null,
      feedback, interventions: record ? interventions : null };
  }
}
