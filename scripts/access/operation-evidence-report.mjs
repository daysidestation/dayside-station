// Read-only companion to the full governance CLI. Never run an owner suite or a capture here.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { contractTree, declarationsAt } from './contract-tree.mjs';
import { readMountedEvidence } from './mounted-evidence.mjs';
import { baseline, evidenceIndex } from './operation-evidence.mjs';
import { permissionMatrix } from './permission-matrix.mjs';

function mounted(report) {
  const rows = new Map();
  for (const [owner, group] of Object.entries(report.owners)) {
    let residuals = 0;
    for (const op of group.operations) {
      for (const row of op.evidence) {
        const key = row.testId;
        if (!key.startsWith(op.id + '/mounted/') && key !== op.id + '/operator-authorization') continue;
        if (rows.has(key) || row.source !== 'coverage') throw Error('Invalid or duplicate mounted case: ' + key);
        if (row.residual) residuals++;
        rows.set(key, { owner, channel: op.channel, row });
      }
    }
    if (residuals !== group.residuals) throw Error('Residual count mismatch: ' + owner);
  }
  if (!rows.size) throw Error('Empty mounted inventory');
  return rows;
}

export function summarize(inventory, artifact) {
  const rows = mounted(inventory);
  const result = {
    revision: inventory.revision, baseline: inventory.baseline, total: rows.size,
    allocated: 0, verified: 0, exempt: 0, historicalResiduals: [], unallocated: [],
    outcomes: { unobserved: 0, passing: 0, missing: 0, stale: 0, skipped: 0, failing: 0, exempt: 0 },
    artifact: null,
  };
  let observations;
  if (artifact !== undefined) {
    const coverage = artifact.sources?.coverage;
    if (artifact.revision !== inventory.revision || artifact.baseline !== inventory.baseline ||
        coverage?.revision !== inventory.revision || !['passing', 'failing', 'stale'].includes(coverage.status)) {
      throw Error('Evidence revision, baseline or coverage source does not match');
    }
    observations = mounted(artifact);
    if (rows.size !== observations.size) throw Error('Incomplete mounted inventory');
    if (typeof artifact.complete !== 'boolean' || ![0, 1].includes(artifact.exitCode))
      throw Error('Missing native completion status');
    result.artifact = { complete: artifact.complete, exitCode: artifact.exitCode, coverage: coverage.status };
  }
  for (const [testId, { owner, channel, row }] of rows) {
    const identity = { owner, channel, testId };
    const allocated = Boolean(row.file && row.assertion && row.assembly);
    if (allocated && (row.residual || row.exception)) throw Error('Conflicting allocation: ' + testId);
    if (allocated) result.allocated++;
    else if (row.exception) result.exempt++;
    else if (row.residual) result.historicalResiduals.push(identity);
    else result.unallocated.push(identity);
    if (!observations) {
      result.outcomes.unobserved++;
      continue;
    }
    const match = observations.get(testId);
    const observed = match?.row;
    if (!observed || match.owner !== owner || match.channel !== channel ||
        !['file', 'assertion', 'assembly', 'expected', 'residual', 'exception'].every(key =>
          isDeepStrictEqual(observed[key], row[key]))) throw Error('Evidence allocation differs: ' + testId);
    const status = observed.status;
    if (!Object.hasOwn(result.outcomes, status) || status === 'unobserved' ||
        (artifact.complete && !['passing', 'exempt'].includes(status)) ||
        (status === 'exempt' && !row.exception) || (status === 'passing' &&
          (!allocated || artifact.sources.coverage.status !== 'passing' || observed.actual == null ||
           !isDeepStrictEqual(observed.actual, row.expected)))) throw Error('Invalid mounted outcome: ' + testId);
    result.outcomes[status]++;
    if (status === 'passing') result.verified++;
  }
  return result;
}

function declarations(ref) {
  const { paths, read } = contractTree(ref);
  return declarationsAt(paths, read);
}

export function inventoryAt(revision, today) {
  if (!/^[a-f0-9]{40}$/.test(revision)) throw Error('Expected a full Git revision');
  const manifests = declarations(revision);
  const historical = declarations(baseline);
  const matrix = permissionMatrix(manifests);
  if (matrix.issues.length || permissionMatrix(historical).issues.length) throw Error('Incomplete permission matrix');
  const registry = readMountedEvidence(contractTree(revision).read);
  // Only project mounted rows. Empty producer reports cannot establish a successful outcome.
  const inventory = evidenceIndex({ revision, reports: {}, manifests, historical, matrix, registry,
    decisions: [], flags: [], today });
  const structural = inventory.issues.find(({ code }) => code === 'invalid-operation' ||
    code === 'invalid-registration' || code === 'invalid-or-expired-exception' || code === 'orphan-evidence');
  if (structural) throw Error('Cannot reconcile mounted evidence: ' + structural.code + ' ' + structural.id);
  return inventory;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: {
    ref: { type: 'string' }, artifact: { type: 'string' }, full: { type: 'boolean' }, base: { type: 'string' },
  } });
  const { ref, base, full } = values;
  if (Boolean(full) !== Boolean(base)) throw Error('Use --full and --base together');
  if (base && !/^[a-f0-9]{40}$/.test(base)) throw Error('Expected a full Git base revision');
  if (values.artifact === '') throw Error('Expected a native api-evidence.json path');
  const inventory = inventoryAt(ref);
  const artifact = values.artifact ? JSON.parse(readFileSync(values.artifact, 'utf8')) : undefined;
  const evidence = summarize(inventory, artifact);
  if (full) {
    const run = spawnSync(process.execPath, ['tools/governance/cli.ts', '--full', '--json', '--ref', ref, '--base', base],
      { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
    if (run.error) throw run.error;
    if (run.status === null) throw Error('Governance CLI did not finish');
    console.log(JSON.stringify({ governance: JSON.parse(run.stdout), evidence }));
    process.exitCode = run.status;
  } else console.log(JSON.stringify(evidence));
}
