export class IMembershipRepository {
  read(_householdId) { throw new Error('IMembershipRepository.read must be implemented'); }
  write(_householdId, _roster) { throw new Error('IMembershipRepository.write must be implemented'); }
}
