export { currentJobPersonId } from "../../../../__capabilities/agent-runtime/server/application/framework/buildAgentRuntime.mjs";
import { contractBinding, dispatchContract, refuseContract, workloadPermission } from './contractDispatch.mjs';
import { createHash } from 'node:crypto';
import { delegatedRunner } from "#system/scheduling/Scheduler.mjs";
import { withJobMemory } from "../../../../__capabilities/agent-runtime/server/application/framework/buildAgentRuntime.mjs";
function inventory(channel, catalog) {
  const registered = new Map((catalog?.surfaces() ?? []).filter(row => row.channel === channel)
    .map(row => [row.operation, row.surfaceId]));
  const mounted = [];
  const opaque = [];
  return {
    report: { mounted, opaque },
    add(operation) {
      mounted.push({ channel, operation, surfaceId: registered.get(operation) ?? 'unattributed-' + channel });
    },
    missing(reason, operation) {
      opaque.push({ channel, reason, ...(operation && { operation }) });
    },
  };
}

// CLI packages are optional in a server image. Import dispatch metadata without
// running the dispatcher, bootstrapping a client or invoking a command.
export async function inspectInstalledCli(catalog) {
  const result = inventory('cli', catalog);
  try {
    const { KNOWN_SUBCOMMANDS, loadCommand } = await import('../../../../tools/cli/_commands.mjs');
    for (const name of KNOWN_SUBCOMMANDS) {
      try {
        const { default: command } = await loadCommand(name);
        if (typeof command?.run !== 'function' || !Array.isArray(command.actions) || !command.actions.length) {
          result.missing('command_actions_unavailable', 'dscli ' + name);
          continue;
        }
        for (const action of command.actions) result.add('dscli ' + name + ' ' + action);
      } catch { result.missing('command_unavailable', 'dscli ' + name); }
    }
  } catch { result.missing('dispatcher_unavailable'); }
  try {
    const { operatorCommands } = await import('../../../../tools/cli/identity-access.cli.mjs');
    for (const command of [...operatorCommands, 'inventory']) result.add('identity-access ' + command);
  } catch { result.missing('operator_commands_unavailable'); }
  return result.report;
}

export function inspectRuntimeJobs({ catalog, store, agents, ambient }) {
  const result = inventory('job', catalog);
  function collect(ids, source) {
    if (!Array.isArray(ids)) return result.missing(source + '_unavailable');
    for (const id of ids) {
      if (typeof id !== 'string' || !id.trim() || id.length > 256) result.missing(source + '_invalid_id');
      else result.add(id);
    }
  }
  collect(store?.loadedJobIds?.(), 'scheduler');
  collect(agents?.list?.(), 'agent_scheduler');
  if (ambient) result.add('ambient-tv');
  return result.report;
}

// Job executors are installed for a single household. Never retarget a queued
// attempt when a credential rotates or a configuration object is mutated.
export function createJobDispatch({ registry, householdId, bindings, resolveScope, legacyHousehold, runtime }) {
  if (legacyHousehold && legacyHousehold === householdId && bindings == null) return undefined;
  const pins = Array.isArray(bindings) ? bindings.map(row => Object.freeze({ ...row })) : [];
  const runDelegated = delegatedRunner({
    verifyWorkload: request => registry?.verifyWorkload(request), resolveScope,
  });
  const dispatch = async (operation, effect, key = { surfaceId: 'delegated-job', channel: 'job', operation }) => {
    if (runtime?.contractsReady?.() === false) refuseContract('policy_adapter_unavailable');
    const matches = pins.filter(row => row.operation === operation);
    if (matches.length !== 1 || matches[0].ownerId !== householdId) throw new Error('Job binding unavailable');
    const { result } = await runDelegated(matches[0], async (receipt, principal, revalidate) => {
      const invoke = () => withJobMemory(receipt, () => effect(receipt));
      if (!runtime) return invoke();
      const binding = contractBinding(runtime.catalog, key);
      if (!binding) refuseContract('unknown_operation');
      if (binding.legacy) return invoke();
      const ctx = {
        householdId, actor: { kind: principal.kind, id: principal.id ?? principal.principalId },
        surface: key.channel === 'job' ? 'job' : 'service', credentialGrants: principal.grants,
        evidence: [{ kind: 'service', expiresAt: Date.now() + 30000 }],
      };
      const verifyPermission = workloadPermission(principal, (action, target) => registry.verifyWorkload({
        credential: matches[0].credential, operation: action, target,
      }));
      return dispatchContract({ key, ctx, input: { receipt }, invoke, revalidate, verifyPermission,
        catalog: runtime.catalog, accessService: runtime.accessService });
    });
    return result;
  };
  dispatch.stateKey = operation => {
    const pin = pins.find(row => row.operation === operation);
    const key = [householdId, operation, pin?.principalId, pin?.personId, pin?.revision];
    return 'dayside-' + createHash('sha256').update(JSON.stringify(key)).digest('hex');
  };
  return dispatch;
}
