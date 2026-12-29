import { ReadInstructionalAppointments } from '../application/usecases/ReadInstructionalAppointments.mjs';
import { isSchoolConfigured } from './schoolConfigured.mjs';

export function createSchoolReads({ householdId, configService, schoolLearnerDirectory, getTeacherToday, getTeachers, schoolRecordsQuery }) {
  const schedule = new ReadInstructionalAppointments({
    householdId, directory: schoolLearnerDirectory, getTeachers,
    appointments: () => {
      const config = configService.getHouseholdAppConfig(householdId, 'school');
      return isSchoolConfigured(config) ? config.instructionalAppointments : null;
    },
  });
  return {
    getTeacherToday, getTeachers,
    learnerOversight: learnerId => schoolRecordsQuery.learnerOversight(learnerId),
    appointments: request => schedule.execute(request),
  };
}
