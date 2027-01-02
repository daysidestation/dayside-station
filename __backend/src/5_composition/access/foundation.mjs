import { createAuthorization } from '../../../../__capabilities/authorization/server/public.mjs';
import { createAccessAudit } from '../../../../__capabilities/authorization/server/adapters/AccessAudit.mjs';
import { YamlServiceCredentialStore, NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { resolveGrants, expandRoleGrants, rolePermissions, validateRolePolicy } from '../../../../__capabilities/iam/server/public.mjs';
import { YamlAccessPolicyStore } from '#adapters/auth/YamlAccessPolicyStore.mjs';
import { createBrowserSurfaceCatalog } from './browserSurfaceInventory.mjs';
import { browserEntryResolvers } from './browserEntryContract.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { ScopedPolicyBindings } from '#apps/auth/ScopedPolicyBindings.mjs';
import { createMembershipRuntime } from './memberships.mjs';
import { compileContracts } from './contractCatalog.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { nfcContracts, meetingContracts, createNfcAssignmentDirectory } from './deviceDispatch.mjs';
import { iamContracts, nativePilotContract } from './policyAdministration.mjs';

// The complete boot assembly selects installed owners explicitly after migration review.
const reviewedServerOwners = Object.freeze(['__backend', '__app_modules/learning/instruct', '__app_modules/learning/school', '__app_modules/wellness/health',
  '__capabilities/content-catalog', '__app_modules/household/agenda', '__capabilities/learning', '__app_modules/money/finance', '__capabilities/audio-mix', 'frontend', 'tools', '__app_modules/wellness/fitness', '__app_modules/media/media-library',
  '__app_modules/learning/piano', '__app_modules/games/chess', '__app_modules/games/together', '__app_modules/money/economy', '__app_modules/household/home', '__app_modules/personal/life', '__capabilities/lifelog', '__app_modules/household/share',
  '__app_modules/games/arcade', '__app_modules/games/emulator', '__app_modules/games/party-games', '__app_modules/household/auto', '__app_modules/household/camera',
  '__app_modules/household/donow', '__app_modules/household/homebot', '__app_modules/household/homeline', '__app_modules/household/screens', '__app_modules/household/showrunner', '__app_modules/household/supervision',
  '__app_modules/media/art', '__app_modules/media/feed', '__app_modules/media/livestream', '__app_modules/media/newsreporter',
  '__app_modules/personal/calendar', '__app_modules/personal/gratitude', '__app_modules/personal/journalist', '__app_modules/personal/triage', '__app_modules/personal/weekly-review', '__app_modules/wellness/nutribot', '__app_modules/wellness/recording',
  '__capabilities/agent-runtime', '__capabilities/approvals', '__capabilities/book-catalog', '__capabilities/device-trust', '__capabilities/home-assistant-bridge',
  '__capabilities/household-identity', '__capabilities/location', '__capabilities/playback', '__capabilities/printable-sheets', '__capabilities/speech', '__capabilities/starter-library', '__capabilities/state-gates']);
const pilotContracts = Object.freeze({
  owners: Object.freeze([...iamContracts.owners, ...nfcContracts.owners]),
  resolvers: Object.freeze({ ...iamContracts.resolvers, ...nfcContracts.resolvers, ...meetingContracts.resolvers }),
  httpAdapters: Object.freeze({ ...iamContracts.httpAdapters, ...nfcContracts.httpAdapters, ...meetingContracts.httpAdapters }),
});
export const installedContracts = Object.freeze({
  ...pilotContracts,
  resolvers: Object.freeze({ ...pilotContracts.resolvers, ...browserEntryResolvers }),
  owners: Object.freeze([...pilotContracts.owners, ...reviewedServerOwners]),
});

// Only the full server assembly has the mounted proxy, school, health, content, agenda, learning, finance and device dispatch evidence.
// An activated NFC pilot can continue independently when contracts are off.
export function selectServerContracts(options) {
  const enabled = options.enabled ?? process.env.DAYSIDE_IAM_CONTRACTS === '1';
  const selected = selectInstalledContracts({ ...options, enabled });
  return serverContracts(selected, enabled);
}

function serverContracts(selected, enabled) {
  return enabled ? Object.freeze({ ...selected, owners: Object.freeze([...selected.owners, ...reviewedServerOwners]), resolvers: Object.freeze({ ...selected.resolvers, ...browserEntryResolvers }) }) : selected;
}

// The warning reader never tries to install a pending review.
export function activeServerContracts(options) {
  const enabled = options.enabled ?? process.env.DAYSIDE_IAM_CONTRACTS === '1';
  return serverContracts(activeDeviceContracts({ ...options, enabled }), enabled);
}

const reviewPath = 'auth/nfc-contract-review';
const activePath = 'auth/nfc-contract-active';
const rolloutSchema = 'nfc-contract-rollout/v1';

// An active pilot survives a change to the global flag. An unactivated review
// has yet to prove its grants during installation and confers no such authority.
function activeDeviceContracts({ primary, dataService, scopedHouseholds, enabled = process.env.DAYSIDE_IAM_CONTRACTS === '1' }) {
  const active = dataService.system.readStrictEntry(activePath);
  if (active.found) {
    if (active.value?.schema !== rolloutSchema || active.value.householdId !== primary
        || typeof active.value.reviewId !== 'string' || !active.value.reviewId || !scopedHouseholds.includes(primary)) {
      throw new Error('Active NFC contract rollout is invalid');
    }
    return pilotContracts;
  }
  // Never downgrade a previously activated household to legacy NFC authorization.
  if (!enabled) return emptyContracts;
  return {
    ...iamContracts, meetingsOnly: true,
    resolvers: { ...iamContracts.resolvers, ...meetingContracts.resolvers },
    httpAdapters: { ...iamContracts.httpAdapters, ...meetingContracts.httpAdapters },
  };
}

/**
 * The primary household's NFC pilot is opt-in. A reviewed decision receipt
 * covers the exact currently served fleet, including valid authenticated
 * submissions and each admin operation. Persist the activation separately
 * after successful assembly so later review removal cannot restore legacy
 * authority.
 */
export function selectInstalledContracts({ configService, dataService, scopedHouseholds, enabled }) {
  const primary = configService.getDefaultHouseholdId();
  const selected = activeDeviceContracts({ primary, dataService, scopedHouseholds, enabled });
  if (!selected.meetingsOnly) return selected;
  const review = dataService.system.readStrictEntry(reviewPath);
  if (!review.found) return selected;
  const receipt = review.value;
  const credentialStore = new YamlServiceCredentialStore({ dataService, householdIds: () => configService.getAllHouseholdIds() });
  const secrets = new NodeServiceCredentialSecrets();
  const tokenFor = (id, device) => configService.getHouseholdAuth(device.content_control.auth_ref || 'dayside-android', primary)?.[id]?.token;
  const configuredPhones = () => Object.entries(configService.getHouseholdDevices(primary)?.devices ?? {})
    .filter(([, device]) => device.content_control?.provider === 'phone-inbox');
  const valid = phones => receipt?.schema === rolloutSchema && receipt.householdId === primary && receipt.approved === true
    && typeof receipt.reviewId === 'string' && receipt.reviewId.length > 0 && scopedHouseholds.includes(primary)
    && Array.isArray(receipt.phones) && receipt.phones.length === phones.length
    && phones.every(([id, device]) => {
      const rows = receipt.phones.filter(phone => phone?.id === id);
      if (rows.length !== 1) return false;
      const row = rows[0];
      const admin = device.nfc_admin === true;
      const level = ['none', 'unlock', 'biometric'].includes(device.nfc_admin_require) ? device.nfc_admin_require : 'unlock';
      const authenticated = Boolean(tokenFor(id, device));
      return (!authenticated || typeof device.owner === 'string' && device.owner.length > 0
          && typeof row.credentialId === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(row.credentialId))
        && row.owner === (device.owner ?? null) && row.require === level
        && ['submit', 'map', 'remove', 'read'].every(action => {
          const eligible = authenticated && (action === 'submit' || admin);
          return row.before?.[action] === eligible && row.after?.[action] === eligible;
        });
    });
  if (!valid(configuredPhones())) throw new Error('NFC contract activation requires reviewed eligibility parity');
  return Object.freeze({ ...pilotContracts, onInstall({ catalog, directory, policies }) {
    // The compiled actions now exist. Verify the reviewed positive decisions
    // against the actual configured token, enrollment and current policy.
    // Review attests the independent hardware/signing checks.
    const phones = configuredPhones();
    if (!valid(phones)) throw new Error('NFC contract activation requires reviewed eligibility parity');
    for (const [id, device] of phones) {
      const row = receipt.phones.find(phone => phone.id === id);
      if (!row.after.submit) continue;
      const credential = credentialStore.read(primary, row.credentialId);
      const member = credential?.owner && directory.forAccount(primary, credential.owner.accountId);
      if (!credential || credential.revoked || credential.kind !== 'device' || credential.id !== id
          || !credential.usages.includes('phone-inbox') || !secrets.matches(tokenFor(id, device), credential.verifierDigest)
          || !member?.active || member.personId !== credential.owner.personId || member.storageKey !== row.owner) {
        throw new Error('NFC reviewed credential is unavailable');
      }
      const ctx = { actor: { kind: 'device', id }, householdId: primary, deviceOwner: credential.owner, membership: member };
      const resource = { type: 'device', id, householdId: primary, ownerId: member.personId };
      const policy = policies.readForDecision(primary);
      const inherited = expandRoleGrants(policy, rolePermissions(catalog), ctx);
      for (const name of ['submit', 'map', 'remove', 'read']) {
        if (!row.after[name]) continue;
        const action = name === 'submit' ? 'nfc.taps.submit' : 'nfc.tags.' + name;
        if (!credential.grants.some(grant => grant.action === action && grant.scope === 'resource'
              && grant.resource?.type === 'device' && grant.resource.id === id && grant.effect === 'allow')
            || resolveGrants(ctx, catalog.action(action), resource, policy, 'candidate', inherited).effect !== 'allow') {
          throw new Error('NFC reviewed eligibility no longer matches current grants');
        }
      }
    }
    if (!dataService.system.writeAtomic(activePath, { schema: rolloutSchema, householdId: primary, reviewId: receipt.reviewId })) {
      throw new Error('Cannot persist NFC contract activation');
    }
  } });
}

const emptyContracts = Object.freeze({ owners: Object.freeze([]), resolvers: Object.freeze({}) });

// Installation and the warning reader must agree on which permissions exist.
export function selectedContractManifests(contractRegistry, load = loadContractManifests) {
  const complete = contractRegistry.owners.includes('__backend');
  const manifests = load(contractRegistry.owners)
    .map(manifest => !complete && pilotContracts.owners.includes(manifest.owner) ? nativePilotContract(manifest) : manifest);
  // Install just the two meeting permissions without activating legacy phone routes.
  if (contractRegistry.meetingsOnly) {
    const [device] = load(nfcContracts.owners);
    const actions = new Set(['device.meetings.read', 'device.meetings.join']);
    manifests.push({ version: device.version, owner: device.owner,
      permissions: device.permissions.filter(row => actions.has(row.id)),
      operations: device.operations.filter(row => actions.has(row.action)) });
  }
  return { manifests, complete };
}

export function createAccessFoundation({
  configService, dataService, clock = Date.now, logger,
  catalog = createBrowserSurfaceCatalog(), bindingCatalogFor, guestFor, approvals, domains, strongSignIn, selectPolicy, installationAuthority,
  contractRegistry = emptyContracts, contractRows, deferContractInstall = false, skipRetiredGrants = false,
}) {
  let ready = !deferContractInstall && !contractRegistry.owners.length;
  let everyOwner = false;
  function installContracts(rows) {
    const { manifests, complete } = selectedContractManifests(contractRegistry);
    if (!manifests.length) {
      ready = true;
      return { permissions: catalog.permissions(), openApi: catalog.openApi(), issues: [] };
    }
    const compiled = compileContracts({ catalog, manifests, rows, resolvers: contractRegistry.resolvers, httpAdapters: contractRegistry.httpAdapters, absent: 'skip' });
    if (compiled.issues.length) throw new Error('Invalid API contracts: ' + JSON.stringify(compiled.issues));
    if (compiled.absent.length) logger?.info?.('access.contracts.not_installed', {
      operations: compiled.absent.length, owners: [...new Set(compiled.absent.map(row => row.owner))].sort() });
    const undeclared = !complete ? [] : rows.filter(row => row.channel === 'http' && row.observed && !catalog.contractVariants(row).length).map(row => row.operation);
    if (undeclared.length) logger?.warn?.('access.contracts.undeclared_routes', { count: undeclared.length, operations: undeclared.slice(0, 50) });
    everyOwner = complete;
    contractRegistry.onInstall?.({ catalog, directory: membershipRuntime.directory, policies });
    ready = true;
    return compiled;
  }
  const membershipRuntime = createMembershipRuntime({
    configService, dataService, clock, logger,
    validateMemberships: (householdId, roster) => bindings.assertValidMembership(householdId, roster),
  });
  const policies = new YamlAccessPolicyStore({
    dataService, catalog, logger, skipRetiredGrants, validateBindings: candidate => bindings.assertValidCandidate(candidate),
    validateRoles: (candidate, options) => validateRolePolicy(candidate, rolePermissions(catalog), options),
  });
  const bindings = new ScopedPolicyBindings({
    policies, memberships: membershipRuntime.directory, guestFor,
    catalogFor(householdId, roster) {
      if (householdId !== null && !configService.householdExists(householdId)) return null;
      const refs = bindingCatalogFor?.(householdId) ?? {};
      return {
        ...refs, action: action => catalog.action(action), members: roster?.members ?? [],
        target(target) {
          if (target.kind === 'person') return roster?.members.some(member => member.personId === target.id) ?? false;
          if (target.kind === 'role') {
            return ['member', 'admin', 'owner'].includes(target.id)
              || roster?.members.some(member => member.roles.includes(target.id)) || refs.target?.(target) === true;
          }
          return refs.target?.(target) === true;
        },
      };
    },
  });
  const audit = createAccessAudit(record => dataService.system.writeAtomic(`auth/audit/${record.receipt}`, record), clock);
  const accessService = new AccessService({
    audit,
    memberships: membershipRuntime.directory, policies, catalog, clock, logger, approvals, domains, strongSignIn, selectPolicy, installationAuthority,
  });
  if (contractRows) installContracts(contractRows);
  const authorization = ({ authenticate, loaders }) => createAuthorization({ catalog, accessService, authenticate, loaders });
  return { ...membershipRuntime, audit, catalog, policies, accessService, bindings, authorization, installContracts,
    nfcAssignmentDevices: createNfcAssignmentDirectory({ configService, dataService, directory: membershipRuntime.directory }), contractsReady: () => ready, contractsComplete: () => everyOwner, contractHttpAdapters: contractRegistry.httpAdapters ?? {} };
}
