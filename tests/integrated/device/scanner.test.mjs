import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { TrustedScannerVerifier } from '../../../__app_modules/wellness/fitness/server/adapters/eventbus/TrustedScannerVerifier.mjs'

it('accepts a signed scanner envelope across the wire and rejects replay', () => {
  const verifier = new TrustedScannerVerifier({ secret: 's'.repeat(48), clock: { now: () => 100000 } })
  const wire = execFileSync(process.execPath, ['__app_modules/wellness/fitness/services/fingerprint/test/emitScan.mjs'], { encoding: 'utf8' })
  expect(JSON.parse(wire).uuid).toBe('stored-template')
  expect(verifier.accept(JSON.parse(wire))).toBe(true)
  expect(verifier.accept(JSON.parse(wire))).toBe(false)
})
