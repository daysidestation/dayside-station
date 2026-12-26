import { householdNfcAdmin, householdNfcCommands, householdNfcRequestMatches } from '#api/v1/routers/admin/nfc.mjs';
import { contractParentKey } from './contractDispatch.mjs';
import { meetingAction, meetingContracts, nfcContracts, hasMeetingGrant } from './deviceDispatch.mjs';
import { selectHttpContract } from './routerPolicies.mjs';

// A native handler has no inherited operation to authorize. Use its real
// selector, declared permissions and resolver. Never run the adapter or claim
// that a household permission proves a credential held by a phone.
export function nativeWarningRules(manifests, adapters = {}) {
  const bindings = new Map();
  for (const manifest of manifests) {
    if (!manifest || manifest.invalid || !nfcContracts.owners.includes(manifest.owner)) continue;
    const permissions = new Map(manifest.permissions.map(p => [p.id, p]));
    const groups = new Map();
    for (const entry of manifest.operations) {
      const key = contractParentKey(entry);
      if (!adapters[key]) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    }
    for (const [key, entries] of groups) {
      const meeting = meetingContracts.httpAdapters[key] === adapters[key];
      const household = nfcContracts.httpAdapters[key] === adapters[key];
      if (!meeting && !household) continue;
      const resolver = meeting ? 'meeting.device' : 'nfc.household';
      const declared = action => {
        const p = permissions.get(action);
        return p?.resolver === resolver && p.resourceType === (meeting ? 'device' : 'household')
          && p.scope === 'household' && p.proof?.includes('session')
          && p.callerKinds?.includes('account') && p.surfaces?.includes('browser');
      };
      if (!entries.every(entry => entry.access === 'protected' && declared(entry.action)
          && (entry.additionalActions ?? []).every(declared))) continue;
      if (meeting) {
        if (entries.length !== 1 || entries[0].variant || entries[0].action !== meetingAction(entries[0].operation.split(' ')[0])) continue;
      } else {
        // A partial manifest cannot speak for the command family.
        const commands = Object.keys(householdNfcCommands);
        if (entries.length !== commands.length || !commands.every(command => entries.some(e =>
          e.variant === command && e.action === 'nfc.household.' + command
          && e.selector?.in === 'body' && e.selector.name === 'op' && e.selector.value === command
          && (command === 'read' || e.additionalActions?.includes('nfc.household.read'))))) continue;
      }
      const catalog = { contractVariants: () => entries };
      const resolve = (meeting ? meetingContracts : nfcContracts).resolvers[resolver];
      bindings.set(key, {
        allCallers: household,
        select(req) {
          const selected = selectHttpContract(catalog, entries[0], req);
          const entry = selected && entries.find(e => e.variant === selected.variant);
          return entry ? { entry, resolve, meeting } : null;
        },
      });
    }
  }
  return (rule, operation) => {
    if (!rule?.nativeContract) return null;
    const key = rule.keys?.find(key => key.operation === operation);
    return key && bindings.get(contractParentKey(key));
  };
}

export async function previewNativePermission({ runtime, req, selected, adminDenied }) {
  const { entry, resolve, meeting } = selected;
  const { primary, accessService } = runtime;
  const identity = req.authIdentity;
  const refuse = (permission = entry.action, reason = 'not_permitted') => ({ permission, effect: 'refuse', reason });
  if (meeting && req.headers.authorization) return identity?.session ? refuse() : { effect: 'unchecked', reason: 'route_check' };
  if (!identity?.session) return refuse(entry.action, 'sign_in_required');
  if (!primary || req.householdId !== primary || identity.householdId !== primary || identity.actor?.kind !== 'account') return refuse();
  if (!meeting && (!householdNfcRequestMatches(req, primary) || !householdNfcAdmin(req) || await adminDenied(req))) return refuse();
  const membership = runtime.directory.forAccount(primary, identity.actor.id);
  if (!membership?.active || membership.personId !== identity.membership?.personId) return refuse();
  const ctx = { ...identity, membership, surface: 'browser' };
  const deviceId = req.params?.deviceId;
  if (meeting && !deviceId) return { effect: 'unchecked' };
  const resource = await resolve(ctx, { deviceId });
  if (!resource || resource.householdId !== primary) return refuse();
  for (const action of [entry.action, ...(entry.additionalActions ?? [])]) {
    const decision = await accessService.explain({ ctx, action, resource, operationId: entry.operationId });
    if (decision.effect !== 'allow' || decision.conditional) {
      return refuse(action, decision.effect === 'unavailable' ? 'rules_unavailable' : 'not_permitted');
    }
  }
  if (meeting) {
    const { grants } = runtime.policies.readForDecision(primary);
    if (!hasMeetingGrant({ grants, action: entry.action, deviceId, identity: ctx })) {
      return refuse(entry.action, 'meeting_device_grant_required');
    }
  }
  return { effect: 'allow', permission: entry.action };
}
