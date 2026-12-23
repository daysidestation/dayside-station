import { chromium } from './adapters/chromium.mjs'
import { esp32 } from './adapters/esp32.mjs'
import { macos } from './adapters/macos.mjs'
import { linux } from './adapters/linux.mjs'
import { android } from './adapters/android.mjs'

// Native adapters join their platform's record as they adopt the resolver.
export const registry = new Map([
  ['android', { status: 'supported', adapter: android }],
  ['macos', { status: 'supported', adapter: macos }],
  ['esp32', { status: 'supported', adapter: esp32 }],
  ['chromium', { status: 'supported', adapter: chromium }],
  ['linux', { status: 'supported', adapter: linux }],
  ['ios', { status: 'planned' }],
  ['garmin', { status: 'planned' }],
])

export function platformRecord(platform, records = registry) {
  const record = records.get(platform)
  if (record?.status === 'planned') {
    throw new Error(platform + ' Dispatch is planned and unsupported. See __platforms/' + platform + '/README.md')
  }
  if (record?.status !== 'supported') throw new Error('Unsupported platform. Run device platforms')
  return record
}
