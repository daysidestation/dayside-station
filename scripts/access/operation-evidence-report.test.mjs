import assert from 'node:assert/strict';
import { test } from 'vitest';
import { summarize } from './operation-evidence-report.mjs';

const revision = 'a'.repeat(40);
const id = 'sample~read';
function fixture() {
  const allocated = {
    testId: id + '/mounted/positive', source: 'coverage', status: 'missing', expected: [200],
    actual: null, residual: false, file: 'owner/api.contract.test.mjs', assertion: 'reads', assembly: 'router',
  };
  const cases = [
    allocated,
    { ...allocated, testId: id + '/mounted/denied', expected: [403] },
    { testId: id + '/mounted/invalid-context', source: 'coverage', status: 'missing', residual: true },
    { testId: id + '/mounted/unavailable', source: 'coverage', status: 'missing', residual: false },
    { testId: id + '/fixture-selectors', source: 'coverage', status: 'passing' },
    { testId: id + '/decision/member', source: 'parity', status: 'passing' },
  ];
  return { revision, baseline: 'b'.repeat(40), owners: { owner: { residuals: 1,
    operations: [{ id, channel: 'http', evidence: cases }] } },
    sources: { coverage: { revision, status: 'passing' } }, complete: false, exitCode: 0 };
}

test('source inventory reports allocation and gaps without assigning runtime outcomes', () => {
  const result = summarize(fixture());
  assert.equal(result.total, 4);
  assert.equal(result.allocated, 2);
  assert.equal(result.verified, 0);
  assert.equal(result.historicalResiduals.length, 1);
  assert.equal(result.unallocated.length, 1);
  assert.equal(result.outcomes.unobserved, 4);
  assert.equal(result.historicalResiduals[0].testId, id + '/mounted/invalid-context');
});

test('only a matching native scenario result can count as verified', () => {
  const report = fixture();
  const artifact = structuredClone(report);
  const cases = artifact.owners.owner.operations[0].evidence;
  Object.assign(cases[0], { status: 'passing', actual: [200] });
  cases[1].status = 'skipped';
  const result = summarize(report, artifact);
  assert.equal(result.verified, 1);
  assert.equal(result.outcomes.skipped, 1);
  assert.equal(result.outcomes.missing, 2);
  assert.equal(result.artifact.complete, false);
  cases[0].actual = [403];
  assert.throws(() => summarize(report, artifact), /outcome/);
});

test('reject stale, incomplete, duplicated or relabelled evidence', () => {
  const report = fixture();
  for (const mutate of [
    a => { a.revision = 'c'.repeat(40); },
    a => { a.sources.coverage.revision = 'c'.repeat(40); },
    a => { a.owners.owner.operations[0].evidence.shift(); },
    a => { a.owners.owner.operations[0].evidence.push(a.owners.owner.operations[0].evidence[0]); },
    a => { a.owners.owner.operations[0].evidence[0].assertion = 'different'; },
    a => { a.owners.owner.operations[0].evidence[2].residual = false; },
  ]) {
    const artifact = structuredClone(report);
    mutate(artifact);
    assert.throws(() => summarize(report, artifact));
  }
});

test('passing suite, exemption and failing source cannot supply a verified outcome', () => {
  const report = fixture();
  const cases = report.owners.owner.operations[0].evidence;
  cases[3].exception = { testId: id + '/unavailable' };
  const artifact = structuredClone(report);
  artifact.sources.coverage.status = 'failing';
  const observed = artifact.owners.owner.operations[0].evidence;
  observed[3].status = 'exempt';
  observed[0].status = 'failing';
  const result = summarize(report, artifact);
  assert.equal(result.verified, 0);
  assert.equal(result.exempt, 1);
  assert.equal(result.outcomes.failing, 1);
  observed[0].status = 'passing';
  observed[0].actual = [200];
  assert.throws(() => summarize(report, artifact), /outcome/);
});
