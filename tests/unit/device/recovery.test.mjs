import { expect, it } from 'vitest'
import { recoveryProbe } from '../../_fixtures/device/recovery.mjs'

// These build a real app. DAYSIDE_TEST_ANDROID=1 makes a machine without the SDK fail instead of skip.
const android = it.runIf(process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || process.env.DAYSIDE_TEST_ANDROID === '1')

android('constrain android payload recovery', async () => {
  expect(await recoveryProbe('interrupted-rotation')).toEqual({ active: 'baked', removedModuleLoaded: false })
}, 300_000)

android('rejects a Gradle-signed payload requiring a different application policy', async () => {
  expect(await recoveryProbe('application-policy')).toEqual({ generated: true, compatible: false, otherDeclarationsEqual: true })
}, 300_000)
