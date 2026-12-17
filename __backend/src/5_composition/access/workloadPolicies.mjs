// Keep this list independent of the runtime inventory. New dispatch names need
// review before they inherit an existing operation's policy.
const dscli = [
  ['system', ['health', 'config'], ['reload']],
  ['ha', ['state', 'list-devices', 'list-areas', 'resolve'], ['toggle', 'call-service']],
  ['content', ['search', 'resolve', 'list-libraries'], ['play']],
  ['memory', ['get', 'list'], ['write', 'delete']],
  ['finance', ['accounts', 'balance', 'transactions'], ['refresh']],
  ['concierge', ['satellites', 'transcripts', 'transcript'], []],
  ['health', ['aggregate', 'compare', 'summarize-change', 'conditional', 'correlate', 'trajectory',
    'regime-change', 'anomalies', 'sustained', 'analyze'], ['periods']],
];

const operatorData = ['preflight', 'surface-inventory', 'preview'];
const operatorCommands = [
  'import-memberships', 'confirm-adult', 'bootstrap-installation-owner', 'bootstrap-owner',
  'recover-owner', 'factor-enrollment', 'recover-factor', 'activate', 'rollback',
];

const delegatedOperations = [
  'health-coach:daily-dashboard', 'lifeplan-guide:cadence-check', 'school:teacher-backlog-nudge',
  'hardware:relay-watchdog', 'school:content-manifest', 'school:retention-sweep',
  'health:template-curation', 'health:catalog-audit', 'lifeplan:ceremony-check', 'lifeplan:drift-refresh',
  'fitness:recap-sweep', 'fitness:trash-retention', 'fitness:voice-memo-retry', 'fitness:transport-incident-retry',
];

const policies = new Map();
function describe(channel, operation, owner, action, kind, authority) {
  policies.set(JSON.stringify([channel, operation]), { owner, action, kind, authority });
}

for (const [owner, reads, writes] of dscli) {
  for (const action of reads) describe('cli', `dscli ${owner} ${action}`, owner, `cli.${owner}.${action}`, 'data');
  for (const action of writes) describe('cli', `dscli ${owner} ${action}`, owner, `cli.${owner}.${action}`, 'command');
}
for (const operation of operatorData) {
  describe('cli', 'identity-access ' + operation, 'identity-access', 'operator.' + operation, 'data', 'operator');
}
for (const operation of operatorCommands) {
  describe('cli', 'identity-access ' + operation, 'identity-access', 'operator.' + operation, 'command', 'operator');
}
describe('cli', 'identity-access inventory', 'identity-access', 'operator.inventory', 'data');
for (const operation of delegatedOperations) {
  const owner = operation.slice(0, operation.indexOf(':'));
  describe('job', operation, owner, 'job.run', 'command', 'delegated');
}
describe('job', 'ambient-tv', 'ambient-tv', 'job.ambient-tv', 'command');

/**
 * Record controls inherited from the installed dispatch paths.
 * The returned pending rows describe recognized operations lacking evidence
 * for an IAM binding. They retain their mounted selector for coverage checks.
 */
export function registerWorkloadPolicies(catalog, mounted, { delegatedJobs = false } = {}) {
  const pending = [];
  const classified = mounted.map(row => {
    const policy = policies.get(JSON.stringify([row.channel, row.operation]));
    if (!policy) return row;
    const { authority, ...inheritedPolicy } = policy;
    const { owner, action, kind } = inheritedPolicy;

    // dscli inherits the shell's access to local data/provider credentials.
    // Its write flag is user intent. The general inventory command can query
    // logs without the operator listener, and ambient TV has its own scheduler.
    if (!authority || (authority === 'delegated' && !delegatedJobs)) {
      const unresolved = { ...row, inheritedPolicy };
      pending.push(unresolved);
      return unresolved;
    }

    // LocalOperatorAuthority checks the private loopback operator key, with a
    // separate key for recovery. Delegated jobs check a pinned workload, owner,
    // revision and person at execution. Cataloging supplies no runtime grants.
    const surfaceId = authority === 'operator' ? 'local-operator-cli' : 'delegated-job';
    const selector = { surfaceId, channel: row.channel, operation: row.operation };
    if (!catalog.surface(selector)) {
      if (!catalog.action(action)) {
        catalog.registerAction({
          id: action,
          scope: authority === 'operator' ? 'system' : 'person',
          callerKinds: ['service'],
          surfaces: [authority === 'operator' ? 'service' : 'job'],
          proof: ['service'],
        });
      }
      const binding = { ...selector, owner, action, kind };
      if (kind === 'data') {
        const projectionId = action + '.result';
        if (!catalog.projection(action, projectionId)) {
          catalog.registerProjection({ id: projectionId, action, audience: 'actor' });
        }
        catalog.registerSurface({ ...binding, projectionId });
      } else {
        const effectTarget = authority === 'delegated' ? 'job.' + row.operation.replace(':', '.') : action;
        catalog.registerSurface({ ...binding, effectTarget });
      }
    }
    return { ...row, surfaceId };
  });
  return { mounted: classified, pending };
}
