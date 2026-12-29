import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { instructionalAppointments } from '../../domain/instructionalAppointments.mjs';

export class ReadInstructionalAppointments {
  constructor({ householdId, appointments, directory, getTeachers }) {
    Object.assign(this, { householdId, appointments, directory, getTeachers });
  }

  async execute({ householdId, learnerId, days }) {
    if (!householdId || householdId !== this.householdId) {
      throw new ApplicationError('School household mismatch', { code: 'school_appointment_scope' });
    }
    const rows = await this.appointments();
    if (rows == null) return null;
    const [learners, { teachers }] = await Promise.all([this.directory.listLearners(), this.getTeachers.execute()]);
    return instructionalAppointments({ rows, householdId, learners, teachers, learnerId, days });
  }
}
