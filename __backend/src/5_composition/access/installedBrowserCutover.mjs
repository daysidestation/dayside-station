import { hasInventoryOwner } from './releaseInventory.mjs';
import { YamlAccessCutoverStore } from '#adapters/auth/YamlAccessCutoverStore.mjs';
import { AccessCutover } from '#apps/auth/AccessCutover.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { isEligibleOwner } from '#domains/access/services/OwnerSuccession.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { createInventoryCutoverReadiness, matchesInstalledEvidence } from './cutoverReadiness.mjs';

const decisions = ['lan-authority', 'local-operator-proof'];
const choices = { 'lan-authority': ['scoped'], 'local-operator-proof': ['loopback-key'] };
const path = 'auth/access-acceptance';
const reject = (code, details) => Object.assign(new ApplicationError('Household access cutover unavailable', { code }), { details });

function observedAction(probe) {
  return typeof probe?.action === 'string' && probe.action.trim().length > 0 && Number.isInteger(probe.status);
}

function evidenceFor(dataService, householdId) {
  const entry = dataService.household.readStrictEntry(path, householdId);
  if (!entry.found) return {};
  const value = entry.value;
  if (value?.schema !== 'household-access-acceptance/v1' || value.householdId !== householdId
    || (value.credentials !== undefined && !Array.isArray(value.credentials))) {
    throw new InfrastructureError('Access acceptance record unavailable', { code: 'store_unreadable' });
  }
  return value;
}

export function createInstalledBrowserCutover({ dataService, configService, scopedAuth, inventory, releaseBuild, checkCoverage, sourceIdentity,
  clock = Date.now, householdActive = () => true, credentialReady = () => false, runtimeHostMapped,
  factorReady = () => false, surfaceReady = () => true, recordAccessEvent }) {
  const multiHousehold = configService.getAllHouseholdIds().length > 1;
  const sensitive = { decisions: [...decisions, 'second-factor'], choices: { ...choices, 'second-factor': ['required', 'password-only'] } };
  const surfaces = {
    'health-personal': { decisions: multiHousehold ? [...decisions, 'health-ownership'] : decisions,
      choices: { ...choices, 'health-ownership': ['per-membership'] }, rehearsals: ['browser-owner', 'health-personal'], affected: ['health-personal'] },
    'life-personal': { decisions, choices, rehearsals: ['browser-owner', 'life-personal'], affected: ['life-personal'] },
    'feed-personal': { decisions, choices, rehearsals: ['browser-owner', 'feed-personal'], affected: ['feed-personal'] },
    'journalist-personal': { decisions, choices, rehearsals: ['browser-owner', 'journalist-personal'], affected: ['journalist-personal'] },
    'triage-personal': { decisions, choices, rehearsals: ['browser-owner', 'triage-personal'], affected: ['triage-personal'] },
    admin: { ...sensitive, rehearsals: ['browser-owner', 'admin'], factorRehearsal: 'factor-admin', affected: ['admin'] },
    'finance-household': { ...sensitive,
      rehearsals: ['browser-owner', 'finance-household'], factorRehearsal: 'factor-finance', affected: ['finance-household'] },
    'auto-household': { decisions, choices, rehearsals: ['browser-owner', 'auto-household'], affected: ['auto-household'] },
    'media-playback': { decisions, choices, rehearsals: ['browser-owner', 'media-playback'], affected: ['media-playback'] },
  };
  for (const surface of Object.values(surfaces)) surface.rehearsals.push('installed-surface');
  if (releaseBuild !== undefined) {
    for (const surface of Object.values(surfaces)) surface.rehearsals.push('release-inventory');
  }
  const policyRevision = id => dataService.system?.read?.('config/auth')?.network_access?.[id]?.revision ?? null;
  function scopedFacts(householdId, surfaceId, evidence) {
    const networkPolicyRevision = policyRevision(householdId);
    const roster = scopedAuth?.memberships.read(householdId);
    const members = roster?.members ?? [];
    const conflicts = members.filter(member => scopedAuth.eligibilityConflicts(householdId, member)).map(member => member.personId);
    const build = sourceIdentity();
    const sourceDigest = build?.source === 'baked-build-metadata' && /^[a-f0-9]{40}$/.test(build.commit ?? '') ? build.metadataSha256 : null;
    const rehearsals = { ...evidence.rehearsals };
    delete rehearsals['installed-surface'];
    const expected = { build: releaseBuild, sourceDigest, householdId, surfaceId };
    const receipt = evidence.installedReceipts?.[surfaceId];
    if (matchesInstalledEvidence(expected, receipt)
        && Number.isSafeInteger(networkPolicyRevision) && networkPolicyRevision >= 1
        && receipt.networkPolicyRevision === networkPolicyRevision
        && surfaces[surfaceId].decisions.every(id => {
          const current = evidence.decisions?.[id];
          const recorded = receipt.decisions?.[id];
          return Number.isSafeInteger(current?.revision) && current.revision >= 1
            && recorded?.revision === current.revision && recorded.choice === current.choice;
        })
        && receipt.foreignEffects === 0
        && observedAction(receipt.positive) && receipt.positive.status >= 200 && receipt.positive.status < 300
        && observedAction(receipt.denied) && [401, 403, 404].includes(receipt.denied.status)) {
      rehearsals['installed-surface'] = { passed: true, sourceDigest };
    }
    const release = rehearsals['release-inventory'];
    if (!releaseBuild || release?.exitCode !== 0 || release.build !== releaseBuild || release.sourceCheckExitCode !== 0) {
      delete rehearsals['release-inventory'];
    }
    const { factorRehearsal } = surfaces[surfaceId];
    if (factorRehearsal && evidence.decisions?.['second-factor']?.choice === 'required'
        && !factorReady({ householdId, surfaceId, rehearsal: rehearsals[factorRehearsal], sourceDigest, runtimeHostMapped })) {
      delete rehearsals[factorRehearsal];
    }
    return {
      sourceDigest, networkPolicyRevision, surfaceCoverage: checkCoverage(), conflicts, decisions: evidence.decisions, rehearsals,
      ownerReady: members.some(member => isEligibleOwner(member) && !conflicts.includes(member.personId)
        && scopedAuth.accounts.credentialFor(member.accountId)?.passwordDigest),
      runtimeReady: Boolean(scopedAuth?.routes.enabledFor({ householdId }) && householdActive(householdId) && surfaceReady(householdId, surfaceId)),
      compatibility: evidence.compatibility,
    };
  }
  function bindingChecks(evidence) {
    const credentialFor = (surfaceId, row) => evidence.credentials?.find(binding => (
      binding?.surfaceId === surfaceId && binding.kind === row.kind && binding.id === row.id
    ));
    return {
      requiresCredential: (_householdId, surfaceId, row) => row.lastSeen !== null
        && credentialFor(surfaceId, row)?.use !== 'other-surface',
      hasCurrentCredential(householdId, surfaceId, row) {
        const credential = credentialFor(surfaceId, row)?.credential;
        return credential?.householdId === householdId && credential.id === row.id && credentialReady(credential);
      },
    };
  }
  const observations = inventory && {
    async report(interval) {
      const report = await inventory.report(interval).catch(() => ({
        coverage: { complete: false }, devices: [], callers: [], unknown: [], hosts: [],
      }));
      if (!report.unknown.length && report.callers.every(row => hasInventoryOwner(row.provisioningOwner))) return report;
      return { ...report, coverage: { ...report.coverage, complete: false } };
    },
  };
  async function readinessFor(householdId, surfaceId) {
    const evidence = evidenceFor(dataService, householdId);
    const facts = () => scopedFacts(householdId, surfaceId, evidence);
    if (!observations) return facts();
    const checks = bindingChecks(evidence);
    const read = createInventoryCutoverReadiness({ inventory: observations, clock, scopedFacts: facts,
      requiresCredential: checks.requiresCredential, credentialReady: checks.hasCurrentCredential, runtimeHostMapped,
    });
    const snapshot = await read(householdId, surfaceId);
    return { ...snapshot, acceptanceSnapshot: JSON.stringify(evidence) };
  }

  return new AccessCutover({ store: new YamlAccessCutoverStore({ dataService }), clock, surfaces, recordAccessEvent,
    householdExists: id => configService.householdExists(id), readinessFor,
    confirmSnapshot(report, snapshot) {
      const { householdId, surfaceId } = report;
      const evidence = evidenceFor(dataService, householdId);
      if (policyRevision(householdId) !== snapshot.networkPolicyRevision || JSON.stringify(evidence) !== snapshot.acceptanceSnapshot) throw reject('stale_revision');
      const current = scopedFacts(householdId, surfaceId, evidence);
      if (!current.ownerReady || !current.runtimeReady || !current.surfaceCoverage?.ok || current.conflicts.length) throw reject('cutover_not_ready');
      if (runtimeHostMapped && snapshot.observedHosts.some(host => !runtimeHostMapped(host))) {
        throw reject('cutover_not_ready', [{ code: 'unmapped_hosts' }]);
      }
      const checks = bindingChecks(evidence);
      if (snapshot.observedRows.some(row => checks.requiresCredential(householdId, surfaceId, row)
        && !checks.hasCurrentCredential(householdId, surfaceId, row))) {
        throw reject('cutover_not_ready', [{ code: 'credentials_unprovisioned' }]);
      }
      const { rehearsals, factorRehearsal } = surfaces[surfaceId];
      const requireFactor = report.decisions['second-factor']?.choice === 'required';
      const needed = requireFactor ? [...rehearsals, factorRehearsal] : rehearsals;
      if (current.sourceDigest !== report.sourceDigest || needed.some(id => current.rehearsals[id]?.passed !== true
        || current.rehearsals[id].sourceDigest !== current.sourceDigest)) {
        throw reject('stale_revision');
      }
    },
  });
}
