import { HouseholdDelegation, HomeRegistry } from '../../../../__capabilities/household-identity/server/public.mjs';
import { YamlHomeRegistry } from '../../../../__capabilities/household-identity/server/adapters/index.mjs';
import { DataServiceAuthAccountRepository } from '#adapters/auth/DataServiceAuthAccountRepository.mjs';
import { YamlLegacyIdentityImportStore } from '#adapters/auth/YamlLegacyIdentityImportStore.mjs';
import { YamlMembershipRepository } from '#adapters/auth/YamlMembershipRepository.mjs';
import { ScopedPersonData } from '#adapters/auth/ScopedPersonData.mjs';
import { LegacyIdentityImport } from '#apps/auth/LegacyIdentityImport.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';

function ageClass(profile, year) {
  const birthYear = Number(profile?.birthyear);
  if (!Number.isInteger(birthYear) || birthYear < 1900 || birthYear > year) return 'unknown';
  const ageByYear = year - birthYear;
  if (ageByYear > 18) return 'adult';
  if (ageByYear < 13) return 'child';
  return ageByYear === 18 ? 'unknown' : 'teen';
}

export function createMembershipRuntime({ configService, dataService, logger, clock = Date.now, validateMemberships }) {
  const accounts = new DataServiceAuthAccountRepository({ configService, dataService });
  const memberships = new YamlMembershipRepository({ dataService, logger, validateMemberships });
  const staging = new YamlLegacyIdentityImportStore({ dataService });
  const homeStore = new YamlHomeRegistry({ dataService, validId: isAccessIdentifier });
  const enrolled = () => homeStore.read() !== null;
  const homeOf = personId => registry.homeOf(personId);
  const acceptsHome = (householdId, personId) => enrolled()
    ? homeOf(personId) === householdId
    : configService.getAllHouseholdIds().length === 1;
  const directory = new MembershipDirectory({
    memberships, householdExists: id => configService.householdExists(id), acceptsHome,
  });
  const personData = new ScopedPersonData({
    directory,
    userData: dataService.user,
    ownsStorageKey(householdId, storageKey) {
      const member = directory.storageOwner(householdId, storageKey);
      if (!member || !enrolled()) return Boolean(member);
      // Imported directories use the immutable person ID. New directories
      // use the same household/person digest as LegacyIdentityImport.
      return storageKey === member.personId || (!homeOf(storageKey)
        && storageKey === `person-${staging.digest([householdId, member.personId]).slice(0, 48)}`);
    },
  });

  const source = {
    /** With `onUnreadable`, a person whose records cannot be read is a member of unknown age in conflict, not an error. */
    read({ v1 = false, onUnreadable = null } = {}) {
      const year = new Date(clock()).getUTCFullYear();
      const rosters = configService.getAllHouseholdIds().sort().map(householdId => ({
        householdId, users: configService.getHouseholdUsers(householdId),
      }));
      const occurrences = new Map();
      for (const { users } of rosters) {
        for (const id of users) occurrences.set(id, (occurrences.get(id) ?? 0) + 1);
      }
      return rosters.map(({ householdId, users }) => ({
        householdId, primary: householdId === configService.getDefaultHouseholdId(),
        people: users.map(personId => {
          if (!isAccessIdentifier(personId)) return { personId, conflict: 'invalid_legacy_membership' };
          let identity;
          try { identity = accounts.readLegacyIdentity(personId, { v1 }); } catch (error) {
            if (!onUnreadable) throw error;
            onUnreadable(personId, error);
            return { personId, conflict: 'unreadable_legacy_records' };
          }
          const { profile, login, hasStorageDirectory } = identity;
          const profileHousehold = profile?.household_id;
          const conflictsWithRoster = profileHousehold ? profileHousehold !== householdId : occurrences.get(personId) > 1;
          if (conflictsWithRoster) return { personId, conflict: 'ambiguous_legacy_owner' };

          const hasAccount = Boolean(login?.password_hash || login?.invite_token)
            || (profile?.type === 'owner' && profileHousehold === householdId);
          const accountId = hasAccount ? `legacy-${staging.digest(personId).slice(0, 48)}` : null;
          const explicitActor = profileHousehold === householdId;
          const roles = ['member'];
          if (explicitActor && profile.type === 'owner' && configService.getHeadOfHousehold(householdId) === personId) {
            roles.push('owner');
          } else if (explicitActor && profile.roles?.includes('household-admin')) {
            roles.push('admin');
          }
          return {
            personId, accountId, alias: hasAccount ? profile?.username || personId : null,
            storageKey: hasStorageDirectory ? personId : null,
            ageClass: ageClass(profile, year), roles,
            credentialsRevision: login ? staging.digest([login.password_hash, login.invite_token]) : null,
            passwordDigest: login?.password_hash ?? null,
          };
        }),
      }));
    },
  };

  const registry = new HomeRegistry({
    source,
    store: homeStore,
    digest: value => staging.digest(value),
  });
  const profileForHousehold = (householdId, personId) => {
    const member = directory.member(householdId, personId);
    return member ? personData.forStorageKey(householdId, member.storageKey).read('profile') : null;
  };

  const importer = new LegacyIdentityImport({ source, memberships, staging, accounts, registry });
  return {
    delegation: new HouseholdDelegation({ store: homeStore, directory }),
    directory, profileForHousehold, memberships, personData, accounts, importer, homeOf,
    registry: {
      previewHomes: () => importer.previewHomes(),
      commitHomes: digest => importer.commitHomes(digest),
      homeOf, enrolled,
    },
  };
}
