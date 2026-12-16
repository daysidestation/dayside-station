export class IAuthSessionRepository {
  create(_input) { throw new Error('IAuthSessionRepository.create must be implemented'); }
  resolve(_selector) { throw new Error('IAuthSessionRepository.resolve must be implemented'); }
  list(_scope) { throw new Error('IAuthSessionRepository.list must be implemented'); }
  revoke(_selector) { throw new Error('IAuthSessionRepository.revoke must be implemented'); }
  revokeAllExcept(_selector) { throw new Error('IAuthSessionRepository.revokeAllExcept must be implemented'); }
  revokeAccount(_accountId) { throw new Error('IAuthSessionRepository.revokeAccount must be implemented'); }
}
