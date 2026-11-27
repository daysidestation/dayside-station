export class IAccessPolicyRepository {
  read(_householdId) { throw new Error('IAccessPolicyRepository.read must be implemented'); }
  activate(_householdId, _expectedRevision, _candidate) { throw new Error('IAccessPolicyRepository.activate must be implemented'); }
}
