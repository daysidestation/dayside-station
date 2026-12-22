import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { inventory } from '../../../tools/device/inventory.mjs'

it('inventory every target', async () => {
  expect(() => inventory(['_extensions/new/README.md'])).toThrow(/unmapped.*new/i)
})

it('rejects new satellites and nested firmware', () => {
  expect(() => inventory(['__app_modules/a/b/satellites/new/file'])).toThrow(/unmapped.*new/i)
  expect(() => inventory(['_extensions/piano/new/platformio.ini'])).toThrow(/unmapped.*new/i)
})

it('rejects an unmapped root firmware configuration', () => {
  expect(() => inventory(['platformio.ini'])).toThrow(/unmapped.*platformio\.ini/i)
})

it('covers the migration baseline independently of external consumers', () => {
  const revision = '9d6a1a3150'
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16e6 }).trim().split('\n')
  const paths = git('ls-tree', '-r', '--name-only', revision)
  const targets = inventory(git('ls-files'), {complete:true})
  expect(targets.filter(t => t.source.startsWith('_extensions/'))).toHaveLength(23)
  expect(targets.filter(t => t.source.includes('/satellites/'))).toHaveLength(5)
  const configs = paths.filter(p => p.split('/').at(-1) === 'platformio.ini')
  expect(configs).toHaveLength(10)
  expect(git('grep', '-Il', '_extensions/', revision, '--', ':(exclude)_extensions/**')).toHaveLength(114)
  for (const path of configs) {
    const { variants } = targets.find(t => path === t.source + '/firmware/platformio.ini')
    const names = git('show', revision + ':' + path).flatMap(line => line.match(/^\[env:(.+?)\]/)?.slice(1) ?? [])
    expect(Object.keys(variants)).toEqual(names)
  }
})

it('includes inherited board settings and variant overrides', () => {
  const [target] = inventory(['__platforms/esp32/targets/kitchen-relay/firmware/platformio.ini'])
  expect(target.variants['m5-atom-ota']).toMatchObject({
    platform: 'espressif32@6.5.0', board: 'm5stack-atom', framework: 'arduino', upload_protocol: 'espota',
  })
})

it('classifies the current tracked sources and supplies migration and recovery details', () => {
  const paths = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 16e6 }).split('\0')
  for (const target of inventory(paths)) {
    for (const field of ['destination', 'owner', 'command', 'recovery']) {
      expect(target[field]).toMatch(/\S/)
    }
    expect(target.consumers.length).toBeGreaterThan(0)
    expect(Object.keys(target.variants).length).toBeGreaterThan(0)
  }
})
