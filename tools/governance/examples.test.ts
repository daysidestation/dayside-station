import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { verifyRecordCases } from './examples.ts';

test('the exact two cases must pass in their declared suite', () => {
  const record = { test: 'adapter.test.mjs', cases: {compatibility: 'old shape', recovery: 'corrupt'} };
  const results = ['old shape','corrupt'].map(title => ({title, status: 'passed'}));
  const suite = { name: resolve(record.test), assertionResults: results };
  assert.doesNotThrow(() => verifyRecordCases([record], [suite]));
  for (const run of [
    [],
    [{ ...suite, name: resolve('unrelated.test.mjs') }],
    [{ ...suite, assertionResults: [results[0], {...results[1], status: 'pending'}] }],
    [{ ...suite, assertionResults: [results[0]] }],
    [suite, suite],
  ]) assert.throws(() => verifyRecordCases([record], run), /adapter.test.mjs/);
});
