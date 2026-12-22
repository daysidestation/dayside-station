import { expect, it } from 'vitest'
import { recoveryProbe } from '../../_fixtures/device/recovery.mjs'

it('constrain android payload recovery', async () => {
  expect(await recoveryProbe('interrupted-rotation')).toEqual({ active: 'baked', removedModuleLoaded: false })
}, 300_000)

it('rejects a Gradle-signed payload requiring a different application policy', async () => {
  expect(await recoveryProbe('application-policy')).toEqual({ generated: true, compatible: false, otherDeclarationsEqual: true })
}, 300_000)
