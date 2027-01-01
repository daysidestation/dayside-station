// __backend/src/3_applications/auth/AuthService.mjs
import { isAuthAccountRepository, isAuthenticationConfiguration } from './ports/IAuthAccountRepository.mjs';
import { PROTECTED_ROLES } from '#domains/access/services/ProfileMembership.mjs';
import { isAuthenticationPrimitives } from './ports/IAuthenticationPrimitives.mjs';
import { createDefaultAuthenticationConfiguration } from './defaultAuthenticationConfiguration.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { assertUsablePassword } from './passwordRule.mjs';

export class AuthService {
  #accounts;
  #authentication;
  #logger;
  #memberships;
  #setupClaims;

  constructor({ accounts, authentication, logger = console, memberships = null, setupClaims = null }) {
    if (!isAuthAccountRepository(accounts)) throw new Error('AuthService requires accounts');
    if (!isAuthenticationPrimitives(authentication)) throw new Error('AuthService requires authentication primitives');
    this.#accounts = accounts;
    this.#authentication = authentication;
    this.#logger = logger;
    this.#memberships = memberships;
    this.#setupClaims = setupClaims;
  }

  needsSetup() {
    const accounts = this.#accounts.listAccounts();
    return accounts.length === 0 || !accounts.some(account => account.passwordDigest);
  }

  async login(username, password) {
    if (username && typeof username === 'object') return this.#loginScoped(username);
    const account = this.#accounts.getAccount(username);
    if (!account?.passwordDigest) return null;
    const valid = await this.#authentication.verifySecret(password, account.passwordDigest);
    if (!valid) return null;

    // Update last login
    this.#accounts.recordLogin(username, new Date().toISOString());

    this.#logger.info('auth.login.success', { username });

    return {
      username: account.username, householdId: account.householdId, roles: account.roles,
    };
  }

  factorAccount(householdId, { loginName, accountId }) {
    const member = accountId ? this.#memberships.forAccount(householdId, accountId)
      : this.#memberships.forLogin(householdId, loginName);
    if (!member?.active || member.ageClass !== 'adult' || !member.accountId) return null;
    return {
      username: member.alias, accountId: member.accountId, personId: member.personId,
      householdId, membershipRevision: member.revision,
      credentialRevision: this.#accounts.credentialFor(member.accountId)?.revision ?? null,
    };
  }

  /** The account a device's owner signs in as; null when it is not one of this household's. */
  accountForDeviceOwner(username, householdId = null) {
    const account = username ? this.#accounts.getAccount(username) : null;
    if (!account || (householdId && account.householdId !== householdId)) return null;
    return { username: account.username, householdId: account.householdId, roles: account.roles };
  }

  async #loginScoped({ householdId, loginName, password }) {
    const membership = this.#memberships?.forLogin(householdId, loginName);
    if (!membership?.accountId) return null;
    if (membership.ageClass !== 'adult') {
      throw new ApplicationError('This account cannot sign in', { code: 'forbidden' });
    }
    const credential = this.#accounts.credentialFor(membership.accountId);
    if (!credential?.passwordDigest || !await this.#authentication.verifySecret(password, credential.passwordDigest)) return null;
    const current = this.#memberships.forAccount(householdId, membership.accountId);
    if (!current?.active || current.personId !== membership.personId || current.revision !== membership.revision || current.ageClass !== 'adult'
        || this.#accounts.credentialFor(membership.accountId)?.revision !== credential.revision) return null;
    return {
      username: membership.alias, accountId: membership.accountId, personId: membership.personId,
      householdId, membershipRevision: current.revision, credentialRevision: credential.revision,
    };
  }

  /** Runs from the local setup command, never from HTTP. */
  prepareClaim(username, profile) {
    return this.#setupClaims.prepare({ username, profile, needsSetup: this.needsSetup() });
  }

  /** Set the first administrator's password. Needs the one-time code from the local setup command. */
  async claim({ username, password, code }) {
    const complete = () => new ApplicationError('Setup already complete', { code: 'setup_complete' });
    if (!this.needsSetup()) throw complete();
    assertUsablePassword(password);
    if (!this.#setupClaims) throw new ApplicationError('Setup is unavailable', { code: 'no_live_code' });

    const account = await this.#setupClaims.redeem({ username, code }, async confirm => {
      const passwordDigest = await this.#authentication.hashSecret(password);
      // Hashing yields. Files may have been restored or another code issued meanwhile.
      confirm();
      if (!this.needsSetup()) throw complete();
      const current = this.#accounts.getAccount(username);
      if (!current?.roles.includes('sysadmin')) {
        throw new ApplicationError('That administrator profile is no longer available', { code: 'administrator_required' });
      }
      // Ensure auth config exists (generates JWT secret if missing)
      this.#accounts.ensureAuthenticationConfiguration(this.#createAuthenticationConfiguration());
      this.#accounts.setCredentials(username, { passwordDigest, authenticatedAt: new Date().toISOString() });
      if (this.#accounts.getAccount(username)?.passwordDigest !== passwordDigest) {
        throw new ApplicationError('The password could not be saved', { code: 'store_unreadable' });
      }
      return current;
    });

    this.#logger.info('auth.claim.complete', { username });

    return {
      username: account.username, householdId: account.householdId, roles: account.roles,
    };
  }

  async generateInvite(username, invitedBy) {
    const account = this.#accounts.getAccount(username);
    if (!account) throw new Error(`User not found: ${username}`);
    // An invite sets the account's password. For the owner's or an administrator's account that
    // is the account itself, so only the owner may issue one: an administrator could otherwise
    // take the owner's sign-in and hand the ownership to themself.
    const roles = Array.isArray(account.roles) ? account.roles : [];
    if ((account.isOwner || roles.some(role => PROTECTED_ROLES.includes(role))) && this.#accounts.getAccount(invitedBy)?.isOwner !== true) {
      this.#logger.warn?.('auth.invite.owner_only', { username, invitedBy });
      throw new ApplicationError('Only the owner can invite an administrator or the owner', { code: 'owner_only' });
    }
    const token = this.#authentication.createInviteToken();
    this.#accounts.createInvite(username, { token, invitedBy, invitedAt: new Date().toISOString() });

    this.#logger.info('auth.invite.generated', { username, invitedBy });

    return { token };
  }

  resolveInviteToken(token) {
    const account = this.#accounts.findInvite(token);
    return account ? { username: account.username, displayName: account.displayName } : null;
  }

  async acceptInvite(token, { password, displayName }) {
    const resolved = this.resolveInviteToken(token);
    if (!resolved) throw new Error('Invalid invite token');

    const { username } = resolved;
    const account = this.#accounts.getAccount(username);
    const passwordDigest = await this.#authentication.hashSecret(password);
    this.#accounts.acceptInvite(username, { passwordDigest, displayName, authenticatedAt: new Date().toISOString() });

    this.#logger.info('auth.invite.accepted', { username });

    return {
      username,
      householdId: account.householdId, roles: account.roles,
    };
  }

  /**
   * Boot step: a fresh install has no authentication configuration until the
   * claim runs. Without one, no route is mapped to an app (so the permission
   * gate treats the admin API as public) and the JWT secret is empty. Write the
   * default role map with a new signing secret. An existing configuration that
   * lacks a piece (roles, household_roles, app_routes, or a non-empty
   * jwt.secret) gets the default for that piece. Return the verified settings
   * so boot does not need to read them a second time through a tolerant reader.
   */
  ensureAuthenticationConfiguration() {
    let existing = this.#accounts.getAuthenticationConfiguration();
    let created = false;
    if (existing === null) {
      const result = this.#accounts.ensureAuthenticationConfiguration(this.#createAuthenticationConfiguration());
      existing = result?.configuration;
      created = result?.created === true;
    }
    const { configuration, added } = this.#completeAuthenticationConfiguration(existing);
    const stored = added.length ? this.#accounts.saveAuthenticationConfiguration(configuration, existing) : existing;
    if (!isAuthenticationConfiguration(stored, { complete: true })) {
      throw new ApplicationError('Authentication configuration unavailable', { code: 'store_unreadable' });
    }
    if (created) this.#logger.info('auth.configuration.created', { reason: 'missing' });
    else if (added.length) this.#logger.info('auth.configuration.repaired', { added });
    return stored;
  }

  getAuthConfig() {
    return this.#accounts.getAuthenticationConfiguration();
  }

  /** Fill the pieces a configuration lacks from the defaults; report which. */
  #completeAuthenticationConfiguration(existing) {
    if (!isAuthenticationConfiguration(existing)) {
      throw new ApplicationError('Authentication configuration unavailable', { code: 'store_unreadable' });
    }
    const defaults = createDefaultAuthenticationConfiguration('');
    const configuration = { ...existing };
    const added = [];
    for (const key of ['roles', 'household_roles', 'app_routes']) {
      if (configuration[key] == null) {
        configuration[key] = defaults[key];
        added.push(key);
      }
    }
    const jwt = configuration.jwt && typeof configuration.jwt === 'object' ? configuration.jwt : null;
    if (!jwt?.secret) {
      configuration.jwt = { ...defaults.jwt, ...(jwt || {}), secret: this.#authentication.createJwtSecret() };
      added.push('jwt');
    }
    return { configuration, added };
  }

  #createAuthenticationConfiguration() {
    return createDefaultAuthenticationConfiguration(this.#authentication.createJwtSecret());
  }
}
