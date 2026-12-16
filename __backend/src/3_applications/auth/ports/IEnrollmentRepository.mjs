export class IEnrollmentRepository {
  read(_householdId) { throw new Error('IEnrollmentRepository.read must be implemented'); }
  write(_householdId, _enrollments) { throw new Error('IEnrollmentRepository.write must be implemented'); }
}
