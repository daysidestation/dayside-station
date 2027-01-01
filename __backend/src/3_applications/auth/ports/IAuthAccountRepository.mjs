import { isRecord } from '#system/utils/canonicalJson.mjs';

// Only check the containers completed by startup. Missing blocks and an
// empty signing secret may be repaired before the settings are used.
export function authenticationConfigurationIssue(value, { complete = false } = {}) {
  if (!isRecord(value)) return 'expected a YAML mapping';
  for (const key of ['roles', 'household_roles', 'app_routes', 'jwt']) {
    if (value[key] == null && !complete) continue;
    if (!isRecord(value[key])) return key + ' must be a mapping';
  }
  if (value.jwt?.secret == null && !complete) return null;
  if (typeof value.jwt.secret !== 'string' || (complete && !value.jwt.secret.length)) {
    return 'jwt.secret must be a nonempty string';
  }
  return null;
}

export function isAuthenticationConfiguration(value, options) {
  return authenticationConfigurationIssue(value, options) === null;
}

export class IAuthAccountRepository {
  readLegacyIdentity(_username) { throw new Error('IAuthAccountRepository.readLegacyIdentity must be implemented'); }
  credentialFor(_accountId) { throw new Error('IAuthAccountRepository.credentialFor must be implemented'); }
  seedCredential(_accountId, _passwordDigest) { throw new Error('IAuthAccountRepository.seedCredential must be implemented'); }
  replaceCredential(_accountId, _expectedRevision, _credential) { throw new Error('IAuthAccountRepository.replaceCredential must be implemented'); }
  listAccounts() { throw new Error('IAuthAccountRepository.listAccounts must be implemented'); }
  getAccount(_username) { throw new Error('IAuthAccountRepository.getAccount must be implemented'); }
  recordLogin(_username, _at) { throw new Error('IAuthAccountRepository.recordLogin must be implemented'); }
  setCredentials(_username, _credentials) { throw new Error('IAuthAccountRepository.setCredentials must be implemented'); }
  removeCredentials(_username) { throw new Error('IAuthAccountRepository.removeCredentials must be implemented'); }
  createInvite(_username, _invite) { throw new Error('IAuthAccountRepository.createInvite must be implemented'); }
  findInvite(_token) { throw new Error('IAuthAccountRepository.findInvite must be implemented'); }
  acceptInvite(_username, _acceptance) { throw new Error('IAuthAccountRepository.acceptInvite must be implemented'); }
  /** Return { configuration, created } using the installed settings if another writer got there first. */
  ensureAuthenticationConfiguration(_configuration) { throw new Error('IAuthAccountRepository.ensureAuthenticationConfiguration must be implemented'); }
  /** Repair the expected document and return the verified settings. */
  saveAuthenticationConfiguration(_configuration, _expected) { throw new Error('IAuthAccountRepository.saveAuthenticationConfiguration must be implemented'); }
  getAuthenticationConfiguration() { throw new Error('IAuthAccountRepository.getAuthenticationConfiguration must be implemented'); }
}

export function isAuthAccountRepository(value) {
  return value != null
    && typeof value.listAccounts === 'function'
    && typeof value.getAccount === 'function'
    && typeof value.recordLogin === 'function'
    && typeof value.setCredentials === 'function'
    && typeof value.createInvite === 'function'
    && typeof value.findInvite === 'function'
    && typeof value.acceptInvite === 'function'
    && typeof value.ensureAuthenticationConfiguration === 'function'
    && typeof value.saveAuthenticationConfiguration === 'function'
    && typeof value.getAuthenticationConfiguration === 'function';
}
