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
