import { Membership, normalizeLoginAlias } from '#domains/access/value-objects/Membership.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';

export class LegacyIdentityImport {
  constructor({ source, memberships, staging, accounts = null, registry = null }) {
    this.registry = registry;
    this.source = source;
    this.memberships = memberships;
    this.staging = staging;
    this.accounts = accounts;
  }

  #candidate(reading) {
    const snapshot = this.source.read(reading);
    const digest = this.staging.digest(snapshot);
    const storage = new Map();
    const accountAges = new Map();
    const registration = this.registry?.previewHomes(snapshot);
    const conflicts = [...(registration?.conflicts ?? [])];
    const readiness = [];
    const rosters = [];
    const credentials = new Map();

    for (const { householdId, people } of snapshot) {
      const persons = new Set();
      const aliases = new Set();
      const accounts = new Set();
      const members = [];
      const missingAdultConfirmation = [];
      for (const person of people) {
        const { personId, accountId = null, ageClass = 'unknown' } = person;
        const storageKey = person.storageKey ?? `person-${this.staging.digest([householdId, personId]).slice(0, 48)}`;
        const alias = person.alias ? normalizeLoginAlias(person.alias) : null;
        const conflict = code => conflicts.push({ code, householdId, personId });
        if (!registration && person.conflict) conflict(person.conflict);
        if (storage.has(storageKey)) conflict('ambiguous_legacy_owner');
        if (persons.has(personId)) conflict('duplicate_person');
        if (alias && aliases.has(alias)) conflict('ambiguous_login_alias');
        if (accountId && accounts.has(accountId)) conflict('duplicate_account_membership');
        if (accountId && accountAges.has(accountId) && accountAges.get(accountId) !== ageClass) {
          conflict('conflicting_account_age');
        }
        storage.set(storageKey, householdId);
        persons.add(personId);
        if (alias) aliases.add(alias);
        if (accountId) {
          accounts.add(accountId);
          accountAges.set(accountId, ageClass);
          const passwordDigest = person.passwordDigest ?? null;
          const previous = credentials.get(accountId);
          if (previous && passwordDigest && previous !== passwordDigest) conflict('conflicting_account_credential');
          if (!previous) credentials.set(accountId, passwordDigest);
        }

        const active = person.active !== false;
        const requestedRoles = person.roles ?? [];
        const roles = ageClass === 'adult' ? requestedRoles : requestedRoles.filter(role => role !== 'owner' && role !== 'admin');
        if (active && ageClass !== 'adult' && requestedRoles.includes('owner')) missingAdultConfirmation.push(personId);
        try {
          members.push(new Membership({ householdId, personId, accountId, storageKey, alias, ageClass, active, roles, revision: 1 }));
        } catch {
          conflict('invalid_legacy_membership');
        }
      }
      const hasOwner = members.some(member => member.active && member.accountId && member.roles.includes('owner'));
      readiness.push({ householdId, hasOwner, missingAdultConfirmation });
      rosters.push({ householdId, schema: 'household-memberships/v1', revision: 1, members });
    }
    return { digest, conflicts, readiness, rosters, credentials, registration };
  }

  #summary(candidate, applied = []) {
    const { digest, conflicts, readiness, rosters } = candidate;
    return {
      digest, conflicts, readiness,
      changes: rosters.filter(row => !applied.includes(row.householdId))
        .map(({ householdId, members }) => ({ householdId, members: members.length })),
      readyForAdminCutover: conflicts.length === 0 && readiness.length > 0 && readiness.every(row => row.hasOwner),
    };
  }

  #matchesProgress(candidate, staged) {
    if (!staged) return false;
    if (staged.digest === candidate.digest) return true;
    if (candidate.registration?.revision !== 0) return false;
    // Before homes, v1 used only auth/login and did not include the primary flag.
    const legacy = this.source.read({ v1: true }).map(({ householdId, people }) => ({ householdId, people }));
    return staged.digest === this.staging.digest(legacy)
      && staged.applied.every(id => candidate.rosters.some(roster => roster.householdId === id));
  }

  preview() {
    const candidate = this.#candidate();
    const staged = this.staging.read();
    return this.#summary(candidate, this.#matchesProgress(candidate, staged) ? staged.applied : []);
  }

  /**
   * The member list an import would create, for reviews that must not save one. One person's unreadable records
   * fail it, unless `onUnreadable(personId, error)` is given: they are then a member of unknown age.
   */
  proposedRoster(householdId, { onUnreadable = null } = {}) {
    return this.#candidate({ onUnreadable }).rosters.find(roster => roster.householdId === householdId) ?? null;
  }

  previewHomes() {
    const { registration, conflicts } = this.#candidate();
    return { ...registration, conflicts };
  }

  commitHomes(digest) {
    return this.staging.withPublicationLock(() => this.#commitHomes(digest));
  }

  #commitHomes(digest) {
    const candidate = this.#candidate();
    if (candidate.registration.digest !== digest || candidate.registration.revision !== 0) {
      throw new ApplicationError('Stale home import', { code: 'identity_import_conflict' });
    }
    return this.#apply(candidate, candidate.digest).registration;
  }

  apply(digest) {
    const publish = () => this.#apply(this.#candidate(), digest).summary;
    if (!this.registry && !this.staging.withPublicationLock) return publish();
    return this.staging.withPublicationLock(publish);
  }

  #apply(candidate, digest) {
    if (candidate.digest !== digest || candidate.conflicts.length) {
      throw new ApplicationError('Identity import preview is stale or conflicted', { code: 'identity_import_conflict' });
    }
    const staged = this.staging.read();
    if (staged && !this.#matchesProgress(candidate, staged)) {
      throw new ApplicationError('A different identity import was staged', { code: 'identity_import_conflict' });
    }
    for (const roster of candidate.rosters) {
      if (staged?.applied.includes(roster.householdId) && candidate.registration?.revision !== 0) continue;
      const current = this.memberships.read(roster.householdId);
      if ((current && this.staging.digest(current) !== this.staging.digest(roster))
          || (!current && staged?.applied.includes(roster.householdId))) {
        throw new ApplicationError('Membership roster changed before import', { code: 'identity_import_conflict' });
      }
    }
    const journal = { before: staged, progress: staged, rosters: [], credentials: [] };
    try {
      const summary = this.#publish(candidate, journal);
      const registration = candidate.registration?.revision === 0
        ? this.registry.commitHomes(candidate.registration.digest) : null;
      return { summary, registration };
    } catch (error) {
      const changed = journal.progress !== staged || journal.rosters.length || journal.credentials.length;
      if (candidate.registration && changed) this.staging.rollback(journal);
      throw error;
    }
  }

  #publish(candidate, journal) {
    const { digest } = candidate;
    let progress = { digest, applied: journal.before?.applied ?? [] };
    if (journal.before?.digest !== digest) {
      this.staging.write(progress);
      journal.progress = progress;
    }
    const summary = this.#summary(candidate, progress.applied);
    if (summary.changes.length && this.accounts) {
      for (const [accountId, passwordDigest] of candidate.credentials) {
        if (candidate.registration) {
          if (this.accounts.credentialFor(accountId)) continue;
          journal.credentials.push(this.accounts.replaceCredential(accountId, 0, { passwordDigest }));
        } else {
          this.accounts.seedCredential(accountId, passwordDigest);
        }
      }
    }
    for (const roster of candidate.rosters) {
      const { householdId } = roster;
      if (progress.applied.includes(householdId)) continue;
      const current = this.memberships.read(householdId);
      if (current && this.staging.digest(current) !== this.staging.digest(roster)) {
        throw new ApplicationError('Membership roster changed before import', { code: 'identity_import_conflict' });
      }
      if (!current) {
        this.staging.backup(householdId, { digest, roster: null });
        this.memberships.write(householdId, roster);
        journal.rosters.push(roster);
      }
      progress = { digest, applied: [...progress.applied, householdId] };
      this.staging.write(progress);
      journal.progress = progress;
    }
    return summary;
  }
}
