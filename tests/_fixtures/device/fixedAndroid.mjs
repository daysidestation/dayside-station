import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { androidFeature } from '../../../tools/device/inventory.mjs'
import { generateRegistration } from '../../../tools/device/generateRegistration.mjs'

// Only for public parity builds. The package comes from the caller's fixture.
export function writeFixedAndroid(directory, manifest, packageName) {
  const [registration] = generateRegistration(manifest)
  const { target, roots, modules, profiles } = JSON.parse(registration.content)
  const id = target.variant
  const capabilities = new Set()
  for (const root of roots) {
    const profile = profiles.find(p => p.id === root)
    const { entry } = modules.find(m => m.id === profile.module)
    const name = androidFeature(entry)?.name
    if (name) capabilities.add(name)
  }
  const device = {
    id, package: packageName, android: { minSdk: 29, targetSdk: 33 },
    shell: { versionCode: 1, versionName: '0.1' },
    control: { port: 8780, lifelinePort: 8781, bind: id === 'phone' ? 'none' : 'loopback' },
    abis: ['arm64-v8a'], capabilities: [...capabilities],
  }
  writeFileSync(join(directory, registration.path), registration.content, { flag: 'wx' })
  writeFileSync(join(directory, id + '.yml'), JSON.stringify(device), { flag: 'wx' })
}
