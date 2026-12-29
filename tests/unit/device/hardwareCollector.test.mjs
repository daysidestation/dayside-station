import { spawnSync } from 'node:child_process'
import { expect, it } from 'vitest'

it('reconciles simulated Linux evidence without opening hardware', () => {
  const run = spawnSync('python3', ['-B', 'tests/unit/device/test_hardware_collector.py'], { encoding: 'utf8' })
  expect(run.status, run.error?.message ?? run.stderr).toBe(0)
  expect(run.stderr).toMatch(/Ran [1-9]\d* tests? in /)
})
