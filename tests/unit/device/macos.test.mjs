import { expect, it } from 'vitest'
import { appendFileSync, copyFileSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { generatePackage } from '../../../__platforms/macos/tools/generate-package.mjs'
import { macAdapter } from '../../../tools/device/adapters/macos.mjs'
import { run } from '../../../tools/device/cli.mjs'
import { resolve } from '../../../tools/device/resolve.mjs'
import { discover } from '../../../tools/device/discover.mjs'
import { profile, tree, write } from '../../_fixtures/device/profiles/tree.mjs'

function fixture(test) {
  const root = tree()
  for (const name of ['Links', 'JournalCapture', 'FoodCapture']) {
    const path = profile(root, name, name)
    if (name === 'Links') appendFileSync(path, 'constraints: {shell: true}\n')
    else appendFileSync(path, 'depends: [capability/screen-host/Links]\n')
    if (name === 'FoodCapture') appendFileSync(path, 'constraints: {microphone: true}\n')
    copyFileSync('tests/_fixtures/device/macos/Module.swift', join(root, '__capabilities/screen-host/macos', name, 'Module.swift'))
  }
  const profiles = discover(root, 'macos')
  const select = names => resolve({ id: 'desk', platform: 'macos', buildable: true,
    profiles: names.map(n => 'screen-host/' + n), include: [], exclude: [], settings: {} }, profiles, new Map(), [])
  test.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  return { root, adapter: macAdapter(root), links: select(['Links']), full: select(['JournalCapture', 'FoodCapture']) }
}

it('composes links without capture targets', ctx => {
  const { links, full } = fixture(ctx)
  expect(generatePackage(links)).not.toMatch(/JournalCapture|FoodCapture/)
  expect(generatePackage(full)).toContain('name: "JournalCapture", dependencies: ["Links"]')
})

it('names both profiles with conflicting shortcuts and rejects source links', ctx => {
  const { root, adapter, links, full } = fixture(ctx)
  full.settings[full.profiles[0].id].shortcut = 'F19'
  full.settings[full.profiles[1].id].shortcut = 'f19'
  expect(adapter.validate(full)[0]).toMatch(/FoodCapture and .*JournalCapture/)
  symlinkSync('Module.swift', join(root, '__capabilities/screen-host/macos/Links/Other.swift'))
  expect(() => adapter.generate(links, join(root, 'stage'))).toThrow(/Symlink/)
})

it.runIf(process.platform === 'darwin')('links only selected registrations on a repeated native build', async ctx => {
  const { root, links, full } = fixture(ctx)
  const out = join(root, 'out')
  const args = ['desk', '--devices', join(root, 'devices'), '--root', root, '--out', out]
  for (const m of [full, links]) {
    write(root, 'devices/desk.yml', JSON.stringify({ ...m.target, profiles: m.roots }))
    const output = []
    const io = { stdout: line => output.push(JSON.parse(line)) }
    expect(await run(['validate', ...args], io)).toBe(0)
    expect(output[0]).toMatchObject({ platform: 'passed' })
    expect(await run(['build', ...args], io)).toBe(0)
    expect(output[1].modules).toEqual(m.modules.map(item => item.id))
    const dir = JSON.parse(readFileSync(join(out, readdirSync(out)[0], 'current.json'))).stage
    const app = join(dir, 'StationMenu.app')
    execFileSync('codesign', ['--verify', '--strict', app])
    const symbols = execFileSync('nm', [join(app, 'Contents/MacOS/StationMenu')]).toString()
    expect(symbols.includes('JournalCapture')).toBe(m === full)
    expect(symbols.includes('FoodCapture')).toBe(m === full)
    expect(readFileSync(join(dir, 'permissions.plist'), 'utf8').includes('audio-input')).toBe(m === full)
  }
// Two full release builds: over four minutes on a busy laptop.
}, 600000)

it('reports both owners of a conflicting shortcut during CLI validation', async ctx => {
  const { root, full } = fixture(ctx)
  for (const [index, name] of ['JournalCapture', 'FoodCapture'].entries()) {
    appendFileSync(join(root, '__capabilities/screen-host/device-profiles/macos', name + '.yml'),
      'defaults: {shortcut: ' + (index ? 'F19' : 'f19') + '}\n')
  }
  write(root, 'devices/desk.yml', JSON.stringify({ ...full.target, profiles: full.roots }))
  let report
  const status = await run(['validate', 'desk', '--root', root, '--devices', join(root, 'devices')],
    { stdout: line => { report = JSON.parse(line) } })
  expect(status).toBe(1)
  expect(report.diagnostics).toEqual(['capability/screen-host/FoodCapture and capability/screen-host/JournalCapture conflict on f19'])
})
