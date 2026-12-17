import { IAuthAccountRepository } from '#apps/auth/ports/IAuthAccountRepository.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { getFileStats } from '#system/utils/FileIO.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { DomainInvariantError } from '#domains/core/errors/index.mjs';

const credentialPath = id => {
  if (!isAccessIdentifier(id)) throw new Error('Invalid account ID');
  return `auth/accounts/${id}.yml`;
};

/** Maps the legacy DataService YAML layout to semantic authentication accounts. */
export class DataServiceAuthAccountRepository extends IAuthAccountRepository {
  #dataService;
  #configService;

  constructor({ dataService, configService }) {
    super();
    if (!dataService || !configService) throw new Error('DataServiceAuthAccountRepository requires dataService and configService');
    this.#dataService = dataService;
    this.#configService = configService;
  }

  #profile(username) { return this.#dataService.user.read('profile', username); }
  // Login state lives at account/login (it is app state, not a credential).
  // Reads fall back to the legacy auth/login for one release; writes never go there.
  #login(username) {
    return this.#dataService.user.read('account/login', username)
      ?? this.#dataService.user.read('auth/login', username);
  }
  #toAccount(username, profile = this.#profile(username), login = this.#login(username)) {
    if (!profile) return null;
    return {
      username: profile.username || username,
      householdId: profile.household_id || this.#configService.getDefaultHouseholdId(),
      roles: profile.roles || [],
      displayName: profile.display_name || '',
      passwordDigest: login?.password_hash || null,
      inviteToken: login?.invite_token || null,
    };
  }

  listAccounts() {
    return [...this.#configService.getAllUserProfiles().entries()]
      .map(([username, profile]) => this.#toAccount(username, profile, this.#login(username)));
  }

  readLegacyIdentity(username, { v1 = false } = {}) {
    try {
      const profile = this.#dataService.user.readStrictEntry('profile', username);
      const current = !v1 && this.#dataService.user.readStrictEntry('account/login', username);
      const login = current.found ? current : this.#dataService.user.readStrictEntry('auth/login', username);
      if ((profile.found && (!profile.value || typeof profile.value !== 'object' || Array.isArray(profile.value)))
          || (login.found && (!login.value || typeof login.value !== 'object' || Array.isArray(login.value)))) {
        throw new Error('Invalid legacy account document');
      }
      let hasStorageDirectory = profile.found || login.found;
      if (!hasStorageDirectory) {
        try {
          hasStorageDirectory = getFileStats(this.#dataService.user.resolveDir('', username)).isDirectory();
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      return {
        profile: profile.value,
        login: login.value,
        hasStorageDirectory,
      };
    } catch (cause) {
      throw new InfrastructureError('Legacy account records unavailable', { code: 'store_unreadable', cause });
    }
  }

  credentialFor(accountId) {
    const path = credentialPath(accountId);
    try {
      const entry = this.#dataService.system.readStrictEntry(path);
      if (!entry.found) return null;
      const value = entry.value;
      if (value?.schema !== 'installation-account/v1' || value.accountId !== accountId
          || !Number.isSafeInteger(value.revision) || value.revision < 1
          || !(value.passwordDigest === null || (typeof value.passwordDigest === 'string' && value.passwordDigest))) {
        throw new Error('Invalid account credential');
      }
      return Object.freeze({ ...value });
    } catch (cause) {
      throw new InfrastructureError('Account credential unavailable', { code: 'store_unreadable', cause });
    }
  }

  seedCredential(accountId, passwordDigest) {
    return this.credentialFor(accountId) ?? this.replaceCredential(accountId, 0, { passwordDigest });
  }

  replaceCredential(accountId, expectedRevision, { passwordDigest, enrollmentId = null }) {
    if (passwordDigest !== null && (typeof passwordDigest !== 'string' || !passwordDigest)) throw new Error('Invalid account credential');
    const current = this.credentialFor(accountId);
    if ((current?.revision ?? 0) !== expectedRevision) {
      throw new DomainInvariantError('Account credential changed', { code: 'stale_revision' });
    }
    const value = { schema: 'installation-account/v1', accountId, passwordDigest, enrollmentId, revision: expectedRevision + 1 };
    if (!this.#dataService.system.writeAtomic(credentialPath(accountId), value)) {
      throw new InfrastructureError('Account credential could not be saved', { code: 'store_unreadable' });
    }
    return value;
  }

  getAccount(username) { return this.#toAccount(username); }

  createOwner({ username, householdId, householdName, passwordDigest, authenticatedAt, authenticationConfiguration }) {
    this.#dataService.user.write('profile', {
      username, household_id: householdId, roles: ['sysadmin'], type: 'owner', group: 'primary',
    }, username);
    this.#dataService.user.write('account/login', {
      password_hash: passwordDigest, invite_token: null, invited_by: null, invited_at: null, last_login: authenticatedAt,
    }, username);
    this.#dataService.household.write('household', {
      household_id: householdId, name: householdName, head: username, users: [username],
    });
    this.#dataService.system.write('config/auth', authenticationConfiguration);
  }

  recordLogin(username, at) {
    const login = this.#login(username) || {};
    this.#dataService.user.write('account/login', { ...login, last_login: at }, username);
  }

  setCredentials(username, { passwordDigest, authenticatedAt }) {
    this.#dataService.user.write('account/login', {
      password_hash: passwordDigest, invite_token: null, invited_by: null, invited_at: null, last_login: authenticatedAt,
    }, username);
  }

  createInvite(username, { token, invitedBy, invitedAt }) {
    const existing = this.#login(username) || {};
    this.#dataService.user.write('account/login', {
      ...existing, invite_token: token, invited_by: invitedBy, invited_at: invitedAt, password_hash: null,
    }, username);
  }

  findInvite(token) {
    for (const [username, profile] of this.#configService.getAllUserProfiles()) {
      const login = this.#login(username);
      if (login?.invite_token === token) return this.#toAccount(username, profile, login);
    }
    return null;
  }

  acceptInvite(username, { passwordDigest, displayName, authenticatedAt }) {
    const profile = this.#profile(username);
    const login = this.#login(username) || {};
    this.#dataService.user.write('account/login', {
      ...login, password_hash: passwordDigest, invite_token: null, last_login: authenticatedAt,
    }, username);
    if (displayName && displayName !== profile?.display_name) {
      this.#dataService.user.write('profile', { ...profile, display_name: displayName }, username);
    }
  }

  ensureAuthenticationConfiguration(configuration) {
    if (!this.#dataService.system.read('config/auth')) this.#dataService.system.write('config/auth', configuration);
  }

  saveAuthenticationConfiguration(configuration) { this.#dataService.system.write('config/auth', configuration); }

  getAuthenticationConfiguration() { return this.#dataService.system.read('config/auth'); }
}

export default DataServiceAuthAccountRepository;
