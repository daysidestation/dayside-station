import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const folders = dir => existsSync(join(root, dir))
  ? readdirSync(join(root, dir), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => dir + '/' + e.name).sort() : []

// Every Android capability by name, with its folder at its owner, relative to
// the repository. __platforms/android/settings.gradle applies the same rule.
export function androidCapabilities() {
  const found = new Map()
  const owners = [...folders('__capabilities'), ...folders('__app_modules').flatMap(folders)]
  for (const dir of owners.flatMap(owner => folders(owner + '/android'))) {
    if (!existsSync(join(root, dir, 'capability.yml'))) continue
    const name = dir.split('/').at(-1)
    if (found.has(name)) throw new Error('Two owners declare the Android capability ' + name)
    found.set(name, dir)
  }
  return found
}
