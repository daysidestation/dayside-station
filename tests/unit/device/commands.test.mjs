import { spawnSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { classify } from '../../../tools/device/boundaries.mjs'

it('forwards TI-86 console arguments without requiring a ROM', () => {
  const result = spawnSync(process.execPath, ['tools/cli/ti86.cli.mjs', '--help'], { encoding:'utf8' })
  expect(result.status).toBe(2) // Existing console usage status.
  expect(result.stdout + result.stderr).toContain('--bundle RELEASE')
})

it('passes the piano simulator address through the forwarding command', () => {
  // A malformed port fails URL validation before a socket can open.
  const result = spawnSync(process.execPath, ['tools/cli/simulation.mjs', '--host', 'localhost',
    '--port', 'invalid'], { encoding:'utf8' })
  expect(result.status).toBe(1)
  expect(result.stdout).toContain('ws://localhost:invalid/ws')
})

it('keeps integration imports scoped to the paired endpoints', () => {
  const from = 'tests/integrated/device/share.test.mjs'
  const to = '__app_modules/household/share/chromium/share/destination.js'
  expect(classify({ from, to, kind:'import' })).toBe('allow')
  expect(classify({ from, to: '__platforms/chromium/private.js', kind:'import' })).toBe('deny')
  expect(classify({ from: 'tests/unit/share.test.mjs', to, kind:'import' })).toBe('deny')
  expect(classify({ from, to, kind:'read' })).toBe('deny')
})
