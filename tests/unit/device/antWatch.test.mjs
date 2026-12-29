import { spawnSync } from 'node:child_process'
import { expect, it } from 'vitest'

it('checks ANT USB recovery against simulated Linux devices', () => {
  const run = spawnSync('python3', ['-B', 'tests/unit/device/test_ant_watch.py'], { encoding: 'utf8' })
  expect(run.status, run.error?.message ?? run.stderr).toBe(0)
  expect(run.stderr).toMatch(/Ran [1-9]\d* tests? in /)
})
