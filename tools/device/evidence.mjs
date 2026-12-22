import { registry } from './registry.mjs'

const requiredChecks = ['privateBuild', 'blankEnrollment', 'replacementCredentials', 'identity',
  'network', 'permissions', 'pairing', 'smoke', 'authority', 'backups', 'offlineBootstrap']
const present = value => typeof value === 'string' && value.length > 0 && value === value.trim()
const record = value => value && typeof value === 'object' && !Array.isArray(value)

// The first row is an independent projection of the reviewed inventory and
// release build. Never derive the expected set from the submitted results.
export function evaluate(evidence) {
  const [plan, ...results] = Array.isArray(evidence) ? evidence : []
  const gaps = new Set()
  const expected = new Map()
  const registrations = new Set()
  const remaining = new Set([...registry].filter(([, entry]) => entry.status === 'supported')
    .map(([platform]) => platform))
  const chromium = new Set(['extension', 'office', 'garage'])
  if (!present(plan?.revision) || !/^[a-f0-9]{40}$/.test(plan.revision)) gaps.add('revision')
  if (plan?.vendorBindingsVerified !== true) gaps.add('vendor-bindings')
  for (const row of Array.isArray(plan?.targets) ? plan.targets : []) {
    if (!record(row) || !present(row.target) || !present(row.selection) || !present(row.binding)
        || !(row.previousRegistration === null || present(row.previousRegistration))
        || !present(row.toolchain) || !present(row.digest) || !/^[a-f0-9]{64}$/.test(row.digest)
        || registry.get(row.platform)?.status !== 'supported') {
      gaps.add('invalid-target')
      continue
    }
    if (expected.has(row.target)) gaps.add('duplicate-target')
    if (row.previousRegistration !== null) registrations.add(row.previousRegistration)
    expected.set(row.target, row)
    remaining.delete(row.platform)
    if (row.platform === 'chromium') chromium.delete(row.selection)
  }
  for (const row of results) {
    const target = expected.get(row?.target)
    if (!target) {
      gaps.add('unexpected-or-duplicate-result')
      continue
    }
    expected.delete(row.target)
    for (const field of ['platform', 'binding', 'selection', 'digest', 'toolchain']) {
      if (row[field] !== target[field]) gaps.add(field)
    }
    if (row.revision !== plan.revision) gaps.add('revision')
    if (row.hardware !== true) gaps.add('hardware')
    if (row.recovery !== true) gaps.add('recovery')
    if (row.previousRegistration !== target.previousRegistration || !present(row.registration)
        || registrations.has(row.registration) || row.checks?.staleRegistrationRevoked !== true) {
      gaps.add('stale-registration')
    }
    registrations.add(row.registration)
    for (const check of requiredChecks) if (row.checks?.[check] !== true) gaps.add(check)
  }
  if (remaining.size || chromium.size || expected.size) gaps.add('missing-target')
  return { ready: gaps.size === 0, gaps: [...gaps].sort() }
}
