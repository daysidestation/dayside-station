import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';

const digest = /^[a-f0-9]{64}$/;

export function matchesInstalledEvidence(expected, receipt) {
  return receipt?.kind === 'installed' && receipt.previewWrites === 0
    && [expected?.build, expected?.sourceDigest].every(value => typeof value === 'string' && digest.test(value))
    && [expected.householdId, expected.surfaceId].every(isAccessIdentifier)
    && ['build', 'sourceDigest', 'householdId', 'surfaceId'].every(key => expected[key] === receipt[key]);
}

const observationLengthMs = 7 * 86_400_000;
const minuteMs = 60_000;

/** Uses the same full, recorded windows and caller ownership inventory as the installed report. */
export function createInventoryCutoverReadiness({ inventory, clock, scopedFacts, requiresCredential, credentialReady, runtimeHostMapped = () => true }) {
  return async function readinessFor(householdId, surfaceId) {
    const until = Math.floor((clock() - 2 * minuteMs) / minuteMs) * minuteMs;
    const since = until - observationLengthMs;
    const [report, facts] = await Promise.all([
      inventory.report({ since: new Date(since).toISOString(), until: new Date(until).toISOString() }),
      scopedFacts(householdId, surfaceId),
    ]);
    const devices = report.devices.map(row => ({ ...row, kind: 'device' }));
    const unknown = report.unknown.filter(row => row.kind !== 'unknown-host')
      .map(row => row.kind === 'station' ? { ...row, kind: 'device' } : row);
    const observedRows = [...devices, ...report.callers, ...unknown].filter(row => row.householdId == null || row.householdId === householdId);
    const omitted = new Map();
    for (const row of observedRows) {
      if (!requiresCredential(householdId, surfaceId, row)) continue;
      if (!await credentialReady(householdId, surfaceId, row)) omitted.set(`${row.kind}:${row.id}`, { kind: row.kind, id: row.id });
    }
    return {
      ...facts,
      observedRows,
      observedHosts: report.hosts.map(row => row.host),
      observation: { since, until, complete: report.coverage.complete === true },
      unmappedHosts: report.hosts.filter(row => row.mapped !== true || !runtimeHostMapped(row.host)).map(row => row.host ?? 'invalid-or-missing-host'),
      unprovisioned: [...omitted.values()].sort((left, right) => left.kind.localeCompare(right.kind) || left.id.localeCompare(right.id)),
    };
  };
}
