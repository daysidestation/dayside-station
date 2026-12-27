import { randomUUID } from 'node:crypto';
import { createHouseholdMembership, mountMembership } from '../../../../__capabilities/iam/server/public.mjs';

const HISTORY = 'auth/membership-history';
const KEPT = 200;

/** The membership changes on record, newest first, as the policy history lists them. */
export function membershipHistory(dataService, householdId) {
  const entries = dataService.household.readStrictEntry(HISTORY, householdId).value?.entries;
  return (Array.isArray(entries) ? entries : []).map(({ receipt, at, change, actor, person, from, to, failed, incomplete }) => ({
    kind: 'membership', receipt, at, change, actor, person, from, to,
    ...(failed ? { failed: true } : {}), ...(incomplete ? { incomplete: true } : {}),
  }));
}

/**
 * Owner, administrator and member, where there is no scoped sign-in (`off` and
 * `warn`): read from the member profiles and the household file, and changed by
 * the owner alone.
 *
 * `authorize(req)` is the Admin parent's own administrator check, asked again
 * for every request (accessModelAuthority). The owner is then read from the
 * stored files, never from the session's roles.
 * __docs/reference/iam/administration.md#owner-administrator-and-member
 */
export function createHouseholdMembershipRoutes({ configStore, configService, dataService, householdId, authorize, endSessions, clock = Date.now, logger = null }) {
  const api = createHouseholdMembership({
    clock, endSessions, logger, token: randomUUID,
    store: {
      readHousehold: () => configStore.readHousehold(),
      writeHousehold(household) {
        configStore.writeHousehold(household);
        // The file is written: the handover has happened. A reader that still holds the old head catches up at restart.
        try { configService.noteHeadOfHousehold?.(householdId, household.head); } catch (error) { logger?.error?.('access.membership.head_not_refreshed', { error: error.message }); }
      },
      readProfile: id => configStore.readMemberProfile(id),
      writeProfile(id, profile) {
        configStore.writeMemberProfile(id, profile);
        try { configService.reloadUserProfile?.(id); } catch (error) { logger?.error?.('access.membership.profile_not_refreshed', { error: error.message }); }
      },
      hasPassword: id => Boolean(configStore.readMemberLogin(id)?.password_hash),
    },
    record(entry) {
      const previous = dataService.household.readStrictEntry(HISTORY, householdId);
      // Only an absent file starts a history. Never replace a damaged one.
      const kept = previous.found === false ? [] : previous.value?.entries;
      if (!Array.isArray(kept)) return false;
      const entries = [{ receipt: randomUUID(), ...entry }, ...kept].slice(0, KEPT);
      return dataService.household.writeAtomic(HISTORY, { entries }, householdId) === true;
    },
  });
  return {
    api,
    mount(router, { path = '/access/membership' } = {}) {
      return mountMembership(router, api, {
        path,
        actorOf: req => req.user?.sub,
        async before(req) {
          const verdict = await authorize(req);
          return verdict?.allowed === true ? null : { status: verdict?.status ?? 403, body: { code: verdict?.code ?? 'forbidden' } };
        },
        failed(error) { logger?.error?.('access.membership.unavailable', { error: error.message }); },
      });
    },
  };
}
