export { currentJobPersonId } from "../../../../__capabilities/agent-runtime/server/application/framework/buildAgentRuntime.mjs";
import { proofUntil } from './proofTime.mjs';
import { inspectOperatorRoutes } from '#api/v1/routers/operator.mjs';
import { allowsWorkloadDispatch } from './workloadPolicies.mjs';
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
    add(operation, evidence) {
      mounted.push({ channel, operation, surfaceId: registered.get(operation) ?? 'unattributed-' + channel, ...evidence });
    },
    missing(reason, operation) {
      opaque.push({ channel, reason, ...(operation && { operation }) });
    },
  };
}

// CLI packages are optional in a server image. Import dispatch metadata without
// running the dispatcher, bootstrapping a client or invoking a command.
export async function inspectInstalledCli(catalog, { listenerConfigured = false } = {}) {
  const result = inventory('cli', catalog);
  const routes = inspectOperatorRoutes();
  // CLI selectors exist in the installed package independently of whether the
  // optional private listener is configured or has started accepting requests.
  const listener = { workloadListenerConfigured: listenerConfigured, workloadListenerListening: false };
  try {
    const dispatch = routes.filter(row => row.operation === 'authorize-cli' && row.method === 'post' && row.authority === 'delegated-cli');
    if (dispatch.length !== 1) throw new Error('CLI dispatcher drift');
    const { KNOWN_SUBCOMMANDS, loadCommand } = await import('../../../../tools/cli/_commands.mjs');
    for (const name of KNOWN_SUBCOMMANDS) {
      try {
        const { default: command } = await loadCommand(name);
        if (typeof command?.run !== 'function' || !Array.isArray(command.actions) || !command.actions.length
            || command.actions.some(action => !['data', 'command'].includes(command.actionKinds?.[action]))) {
          result.missing('command_actions_unavailable', 'dscli ' + name);
          continue;
        }
        for (const action of command.actions) result.add('dscli ' + name + ' ' + action, {
          source: 'tools/cli/commands/' + name + '.mjs', sourceOwner: 'tools', workloadOwner: name,
          workloadAction: 'cli.' + name + '.' + action, workloadAuthority: 'delegated-cli',
          workloadKind: command.actionKinds[action], ...listener,
        });
      } catch { result.missing('command_unavailable', 'dscli ' + name); }
    }
  } catch { result.missing('dispatcher_unavailable'); }
  try {
    const { operatorCommands, operatorMethod, operatorKind } = await import('../../../../tools/cli/identity-access.cli.mjs');
    const { requiresRecoveryKey } = await import('../../../../tools/cli/_identityOperator.mjs');
    for (const command of [...operatorCommands, 'inventory']) {
      const inventory = command === 'inventory';
      const expected = inventory ? 'delegated-cli' : requiresRecoveryKey(command) ? 'recovery' : 'operator';
      const route = routes.filter(row => row.operation === (inventory ? 'authorize-cli' : command));
      if (route.length !== 1 || route[0].authority !== expected
          || route[0].method !== operatorMethod(command)) {
        result.missing('operator_dispatch_drift', 'identity-access ' + command);
        continue;
      }
      result.add('identity-access ' + command, {
        source: 'tools/cli/identity-access.cli.mjs', sourceOwner: 'tools', workloadOwner: 'identity-access',
        workloadAction: 'operator.' + command,
        workloadAuthority: inventory ? 'operator-inventory' : route[0].authority,
        workloadKind: operatorKind(command), ...listener,
      });
    }
  } catch { result.missing('operator_commands_unavailable'); }
  return result.report;
}

// A household names its own news reports, and mail triage adds a numbered job for each
// further schedule. Those share one reviewed operation. Each still needs a credential
// for its own job id.
const jobContract = (jobId, executor) => executor === 'newsreporter' ? 'newsreporter:report'
  : /^triage:pass:\d+$/.test(jobId) ? 'triage:pass' : jobId;

export function inspectRuntimeJobs({ catalog, store, agents, ambient }) {
  const result = inventory('job', catalog);
  function add(operation, authority, executor = null) {
    result.add(operation, { source: '__backend/src/app.mjs', sourceOwner: '__backend',
      workloadOwner: operation.split(':')[0], workloadAction: 'job.run', workloadAuthority: authority, workloadKind: 'command',
      ...(authority === 'scheduler' && { workloadExecutor: executor }),
    });
  }
  function collect(ids, source) {
    if (!Array.isArray(ids)) return result.missing(source + '_unavailable');
    const added = new Set();
    for (const entry of ids) {
      const id = typeof entry === 'string' ? entry : entry?.id;
      if (typeof id !== 'string' || !id.trim() || id.length > 256) { result.missing(source + '_invalid_id'); continue; }
      const operation = jobContract(id, entry?.executor);
      if (!added.has(operation)) add(operation, source, entry?.executor);
      added.add(operation);
    }
  }
  collect(store?.loadedJobDescriptors ? store.loadedJobDescriptors() : store?.loadedJobIds?.(), 'scheduler');
  collect(agents?.list?.(), 'agent_scheduler');
  if (ambient) add('ambient-tv', 'ambient');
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
  const dispatch = async (operation, effect, key = { surfaceId: 'delegated-job', channel: 'job', operation }, authority, executor) => {
    if (runtime?.contractsReady?.() === false) refuseContract('policy_adapter_unavailable');
    const matches = pins.filter(row => row.operation === operation);
    if (matches.length !== 1 || matches[0].ownerId !== householdId) throw new Error('Job binding unavailable');
    const { result } = await runDelegated(matches[0], async (receipt, principal, revalidate) => {
      const invoke = () => withJobMemory(receipt, () => effect(receipt));
      if (!runtime) return invoke();
      const binding = contractBinding(runtime.catalog, key);
      if (!binding) refuseContract('unknown_operation');
      if (binding.legacy) {
        if (!allowsWorkloadDispatch(runtime.catalog, key, authority, executor)) refuseContract('unknown_operation');
        const registered = binding.legacy;
        if (key.channel === 'job' ? key.operation !== jobContract(operation, executor) || registered.action !== 'job.run'
          : key.channel !== 'cli' || registered.action !== operation) refuseContract('unknown_operation');
        if (!await revalidate()) refuseContract('unauthenticated');
        return invoke();
      }
      const ctx = {
        householdId, actor: { kind: principal.kind, id: principal.id ?? principal.principalId },
        surface: key.channel === 'job' ? 'job' : 'service', credentialGrants: principal.grants,
        evidence: [{ kind: 'service', expiresAt: proofUntil(runtime.accessService) }],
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

// Each installed scheduler has a separate dispatch entry; a job name cannot
// borrow another scheduler's reviewed registration or the CLI delegation.
export function dispatchForScheduler(dispatch, authority) {
  if (!dispatch) return undefined;
  return (operation, effect, executor) => dispatch(operation, effect,
    { surfaceId: 'delegated-job', channel: 'job', operation: jobContract(operation, executor) }, authority, executor);
}
