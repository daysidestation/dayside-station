import { expect, it } from 'vitest'
import { evaluate } from '../../../tools/device/evidence.mjs'

function ledger() {
  const targets = ['android', 'macos', 'esp32', 'linux', 'extension', 'office', 'garage'].map((selection, i) => ({
    target: 'target-' + i, platform: i < 4 ? selection : 'chromium', selection,
    binding: 'binding-' + i, previousRegistration: i ? 'old-' + i : null, digest: String(i + 1).repeat(64), toolchain: 'lock-1',
  }))
  const revision = 'a'.repeat(40)
  return [{ targets, revision, vendorBindingsVerified: true }, ...targets.map(target => ({
    ...target, registration: 'fresh-' + target.target, revision, recovery: true, hardware: true,
    checks: { privateBuild: true, blankEnrollment: true, replacementCredentials: true,
      staleRegistrationRevoked: true, identity: true, network: true, permissions: true,
      pairing: true, smoke: true, authority: true, backups: true, offlineBootstrap: true },
  }))]
}

it('rejects stale registration even with otherwise complete evidence', () => {
  const rows = ledger()
  rows[1].checks.staleRegistrationRevoked = false
  expect(evaluate(rows)).toMatchObject({ ready: false, gaps: expect.arrayContaining(['stale-registration']) })
})

it('accepts complete synthetic results in any order', () => {
  const [plan, ...results] = ledger()
  expect(evaluate([plan, ...results.reverse()])).toEqual({ ready: true, gaps: [] })
})

it.each(['hardware', 'recovery', 'binding', 'digest', 'revision', 'toolchain', 'selection', 'platform'])(
  'blocks mismatched or unverified %s without printing submitted values', field => {
    const rows = ledger()
    rows[1][field] = 'private-canary'
    const result = evaluate(rows)
    expect(result).toEqual({ ready: false, gaps: [field] })
  })

it('requires each check, including vendor validation, separately', () => {
  for (const check of Object.keys(ledger()[1].checks)) {
    const rows = ledger()
    delete rows[1].checks[check]
    expect(evaluate(rows).ready).toBe(false)
  }
  const rows = ledger()
  delete rows[0].vendorBindingsVerified
  expect(evaluate(rows).gaps).toEqual(['vendor-bindings'])
})

it('rejects missing families or display roles even if omitted from both inputs', () => {
  for (let i = 0; i < 6; i++) {
    const rows = ledger()
    rows.splice(i + 1, 1)
    expect(evaluate(rows).ready).toBe(false)
    rows[0].targets.splice(i, 1)
    expect(evaluate(rows).ready).toBe(false)
  }
})

it('rejects malformed, duplicate and unknown records', () => {
  const rows = ledger()
  for (const invalid of [null, [], [null], [...rows, rows[1]], [...rows, null],
    [...rows, { ...rows[1], target: 'unknown' }]]) expect(evaluate(invalid).ready).toBe(false)
  rows[0].targets.push(rows[0].targets[0])
  expect(evaluate(rows).ready).toBe(false)
})

it('blocks replay across targets even with an affirmative revocation check', () => {
  for (const registration of ['old-1', 'old-1 ', 'old-2', 'fresh-target-2', null]) {
    const rows = ledger()
    rows[2].registration = registration
    expect(evaluate(rows)).toEqual({ ready: false, gaps: ['stale-registration'] })
  }
  const rows = ledger()
  rows[2].previousRegistration = null
  expect(evaluate(rows).gaps).toContain('stale-registration')
})
