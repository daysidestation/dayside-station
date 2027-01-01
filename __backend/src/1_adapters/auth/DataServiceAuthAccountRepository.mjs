import { isDeepStrictEqual } from 'node:util';
import { IAuthAccountRepository, authenticationConfigurationIssue, isAuthenticationConfiguration } from '#apps/auth/ports/IAuthAccountRepository.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { getFileStats, getLinkStatsIfPresent } from '#system/utils/FileIO.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { DomainInvariantError } from '#domains/core/errors/index.mjs';

const credentialPath = id => {
  if (!isAccessIdentifier(id)) throw new Error('Invalid account ID');
  return `auth/accounts/${id}.yml`;
};

const configurationPath = 'config/auth';

/** Maps the legacy DataService YAML layout to semantic authentication accounts. */
export class DataServiceAuthAccountRepository extends IAuthAccountRepository {
  #dataService;
  #configService;

  #logger;

  constructor({ dataService, configService, logger }) {
    super();
    if (!dataService || !configService) throw new Error('DataServiceAuthAccountRepository requires dataService and configService');
    this.#dataService = dataService;
    this.#configService = configService;
    this.#logger = logger;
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
      // The household's owner. Read with the roles: both say whose account this is.
      isOwner: profile.type === 'owner' && this.#configService.getHeadOfHousehold?.(profile.household_id || this.#configService.getDefaultHouseholdId()) === (profile.username || username),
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

  recordLogin(username, at) {
    const login = this.#login(username) || {};
    this.#dataService.user.write('account/login', { ...login, last_login: at }, username);
  }

  setCredentials(username, { passwordDigest, authenticatedAt }) {
    this.#dataService.user.write('account/login', {
      password_hash: passwordDigest, invite_token: null, invited_by: null, invited_at: null, last_login: authenticatedAt,
    }, username);
  }

  /** The person can no longer sign in, by password or by an unused invitation. */
  removeCredentials(username) {
    const login = this.#login(username);
    if (!login) return;
    this.#dataService.user.write('account/login', {
      ...login, password_hash: null, invite_token: null, invited_by: null, invited_at: null,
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
    const current = this.getAuthenticationConfiguration();
    if (current !== null) return { configuration: current, created: false };
    return { configuration: this.#writeConfiguration(configuration), created: true };
  }

  saveAuthenticationConfiguration(configuration, expected) {
    const current = this.getAuthenticationConfiguration();
    if (current === null || !isDeepStrictEqual(current, expected)) {
      throw new InfrastructureError('Authentication configuration changed during startup', { code: 'store_unreadable' });
    }
    return this.#writeConfiguration(configuration);
  }

  #writeConfiguration(configuration) {
    try {
      if (isAuthenticationConfiguration(configuration, { complete: true })
          && this.#dataService.system.write(configurationPath, configuration) === true) {
        const stored = this.getAuthenticationConfiguration();
        if (isDeepStrictEqual(stored, configuration)) return stored;
      }
    } catch { /* Keep settings and storage diagnostics out of errors. */ }
    throw new InfrastructureError('Authentication configuration could not be saved', { code: 'store_unreadable' });
  }

  getAuthenticationConfiguration() {
    const system = this.#dataService.system;
    let issue;
    try {
      const alternate = system.resolvePath && getLinkStatsIfPresent(system.resolvePath(configurationPath + '.yaml'));
      const { found, value } = system.readStrictEntry(configurationPath);
      if (alternate) {
        // Startup has always read auth.yml. Keep a working station online,
        // but do not create or repair either file while both could hold settings.
        if (found && isAuthenticationConfiguration(value, { complete: true })) {
          this.#logger?.warn?.('auth.configuration.ignored-alternate', { file: 'system/config/auth.yaml' });
          return value;
        }
        issue = 'move the extra auth.yaml aside after verifying the correct settings';
      } else {
        if (found === false && value == null) return null;
        issue = authenticationConfigurationIssue(value);
        if (found === true && !issue) return value;
      }
    } catch { /* YAML errors may contain source text. Never include it in diagnostics. */ }
    throw new InfrastructureError('Check system/config/auth.yml. ' + (issue ?? 'Check read access and YAML syntax'), { code: 'store_unreadable' });
  }
}

export default DataServiceAuthAccountRepository;
