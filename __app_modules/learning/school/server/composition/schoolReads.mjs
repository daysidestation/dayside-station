import { ReadInstructionalAppointments } from '../application/usecases/ReadInstructionalAppointments.mjs';
import { isSchoolConfigured } from './schoolConfigured.mjs';

export function createSchoolReads({ sessions, guidedLessonService, exchange, householdId, configService, schoolLearnerDirectory, getTeacherToday, getTeachers, schoolCurriculumQuery, schoolRecordsQuery }) {
  const schedule = new ReadInstructionalAppointments({
    householdId, directory: schoolLearnerDirectory, getTeachers,
    appointments: () => {
      const config = configService.getHouseholdAppConfig(householdId, 'school');
      return isSchoolConfigured(config) ? config.instructionalAppointments : null;
    },
  });
  return {
    getTeacherToday, getTeachers,
    guidedLessonService, exchange,
    gradeChanges: sessions?.gradeChanges?.bind(sessions),
    instructionUnit: id => schoolCurriculumQuery.instructionUnit(id),
    materials: () => schoolCurriculumQuery.publishedMaterials(),
    courses: learners => schoolCurriculumQuery.courseOverview(learners),
    learnerOversight: learnerId => schoolRecordsQuery.learnerOversight(learnerId),
    appointments: request => schedule.execute(request),
  };
}
