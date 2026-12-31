import { execFileSync } from 'node:child_process'
import { basename, dirname, join } from 'node:path'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { registry } from '../../../tools/device/registry.mjs'
import { build } from '../../../tools/device/build.mjs'
import { expect, it } from 'vitest'
import { extensionManifest, numbered } from '../../../tools/device/adapters/chromium.mjs'
import { chromiumPackage } from '../../../__platforms/chromium/shell/package.mjs'
import { DISPATCH_KEY } from '../../../shared/contracts/devices/dispatchExtension.mjs'
import { discover } from '../../../tools/device/discover.mjs'
import { resolve } from '../../../tools/device/resolve.mjs'

function select(profile, variant) {
  return resolve({ id: 'browser', platform: 'chromium', variant, buildable: true,
    profiles: ['share/' + profile], include: [], exclude: [], settings: {} },
  discover('.', 'chromium'), new Map(), [])
}

it('compose chromium sharing', () => {
  const shareOnly = select('share')
  expect(extensionManifest(shareOnly).content_scripts ?? []).toEqual([])
})

it('uses the extension target by default and rejects other variants', () => {
  expect(extensionManifest(select('share', 'extension'))).toEqual(extensionManifest(select('share')))
  expect(() => extensionManifest(select('share', 'unknown'))).toThrow(/target/)
})

it('packages dependencies even when only the optional profile is a root', () => {
  const full = extensionManifest(select('youtube'))
  expect(full.content_scripts).toEqual([{
    matches: ['https://www.youtube.com/*', 'https://music.youtube.com/*'], js: ['youtube.js']
  }])
})

it('removes optional files and registration on rebuild and detects a changed worker', async ctx => {
  const out = mkdtempSync(join(tmpdir(), 'mv3-'))
  ctx.onTestFinished(() => rmSync(out, { recursive: true, force: true }))
  const adapter = registry.get('chromium').adapter
  const worker = path => execFileSync('unzip', ['-p', path, 'shell-worker.js']).toString()
  const full = await build(select('youtube'), adapter, out)
  expect(full.modules).toHaveLength(2)
  expect(worker(full.path)).toMatch(/type === ["']youtube["']/)
  // Dispatch's own screens are in the package, and nothing in them names a station.
  const names = execFileSync('unzip', ['-Z1', full.path]).toString().trim().split('\n')
  expect(names).toEqual(expect.arrayContaining(['app.js', 'app.css', 'pairing.js']))
  expect(names).not.toContain('background.js')
  expect(execFileSync('unzip', ['-p', full.path, 'popup.html']).toString()).not.toMatch(/https?:|iframe/)
  // No file names a folder of the computer that built it.
  for (const file of names.filter(name => /\.(js|css|html|json)$/.test(name))) expect(execFileSync('unzip', ['-p', full.path, file], { maxBuffer: 1e8 }).toString().includes(basename(out)), file).toBe(false)
  const reduced = await build(select('share'), adapter, out)
  expect(reduced.modules).toEqual(['app/household/share/share'])
  // Its files, its registration and its code are gone. The share feature still names YouTube as a site it plays.
  expect(execFileSync('unzip', ['-Z1', reduced.path]).toString()).not.toMatch(/youtube/i)
  for (const file of ['manifest.json', 'features.js']) expect(execFileSync('unzip', ['-p', reduced.path, file]).toString()).not.toMatch(/youtube/i)
  expect(worker(reduced.path)).not.toMatch(/type === ["']youtube["']/)
  expect(worker(reduced.path)).not.toMatch(/^\s*(import|export)\b/m)
  writeFileSync(join(dirname(reduced.path), 'features.js'), '')
  execFileSync('zip', ['-q', reduced.path, 'features.js'], { cwd: dirname(reduced.path) })
  expect(() => adapter.inspectArtifact(reduced.path)).toThrow(/Invalid extension file/)
  // Two whole builds, screens included.
}, 120_000)

it('numbers a build by its commits, says when it has changes of its own, and does without Git', ctx => {
  const root = mkdtempSync(join(tmpdir(), 'mv3-'))
  ctx.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const shell = { version: '0.0.2' }
  expect(numbered(shell, root)).toEqual(shell)
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=a', '-c', 'user.email=a@example.org', '-c', 'core.hooksPath=/dev/null', ...args])
  git('init', '-q')
  for (const text of ['one', 'two']) { writeFileSync(join(root, 'a'), text); git('add', 'a'); git('commit', '-qm', text) }
  expect(numbered(shell, root)).toEqual({ version: '0.0.2.2' })
  writeFileSync(join(root, 'a'), 'three')
  expect(numbered(shell, root)).toEqual({ version: '0.0.2.2', version_name: '0.0.2.2 with local changes' })
})

const icons = { 16: 'icon-16.png', 32: 'icon-32.png', 48: 'icon-48.png', 128: 'icon-128.png' }

it('ships the mark at each size it names', () => {
  for (const [size, file] of Object.entries(icons)) {
    const png = readFileSync('__platforms/chromium/shell/' + file)
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([Number(size), Number(size)])
  }
})

const every = ['share/youtube', 'notes/capture', 'computer-activity/browser']
const compose = profiles => extensionManifest(resolve({ id: 'browser', platform: 'chromium', buildable: true,
  profiles, include: [], exclude: [], settings: {} }, discover('.', 'chromium'), new Map(), []))

it.each(every)('gives %s alone the same extension, plus only the access it names', profile => {
  const { optional_permissions, content_scripts, ...shell } = compose([profile])
  expect(shell).toEqual({ manifest_version: 3, name: 'Dayside Dispatch', key: DISPATCH_KEY, version: '0.0.2',
    description: expect.any(String), permissions: ['activeTab', 'alarms', 'contextMenus', ...(profile.startsWith('computer-activity/') ? [] : ['scripting']), 'storage'],
    optional_host_permissions: ['https://*/*', 'http://*/*'], incognito: 'not_allowed',
    icons, action: { default_icon: icons, default_title: 'Dayside Dispatch', default_popup: 'popup.html' }, omnibox: { keyword: 'ds' },
    background: { service_worker: 'shell-worker.js' }, options_page: 'options.html' })
  expect(Boolean(content_scripts)).toBe(profile === 'share/youtube')
  expect(optional_permissions).toEqual(profile === 'computer-activity/browser' ? ['history', 'idle', 'tabs'] : undefined)
})

it('composes every feature in one extension with distinct ids, one button and one place for typed text', async () => {
  const manifest = compose(every)
  expect(manifest.optional_permissions).toEqual(['history', 'idle', 'tabs'])
  expect(manifest.content_scripts).toHaveLength(1)
  const features = await Promise.all([
    '__app_modules/household/share/chromium/share/index.js', '__app_modules/household/share/chromium/youtube/youtube-worker.js',
    '__app_modules/personal/notes/chromium/capture/index.js', '__capabilities/computer-activity/chromium/browser/index.js',
  ].map(async path => (await import('../../../' + path)).default))
  expect(new Set(features.map(f => f.id)).size).toBe(features.length)
  for (const once of ['button', 'typed']) expect(features.filter(f => f[once]).map(f => f.id), once).toEqual(['share'])
})

it('gives a private build the one station it is for, and every other build none', () => {
  const of = record => resolve({ id: 'browser', platform: 'chromium', buildable: true, profiles: ['share/share'], include: [], exclude: [], settings: {}, record }, discover('.', 'chromium'), new Map(), [])
  const mine = of({ station: 'https://station.example:8443' }), none = of({})
  expect(extensionManifest(mine).host_permissions).toEqual(['https://station.example/*'])
  expect(extensionManifest(none).host_permissions).toBeUndefined()
  // The address reaches the package alone, never what is written about the build.
  expect(JSON.stringify(mine)).not.toContain('station.example')
  expect(mine.digests.station).toHaveLength(64)
  for (const station of ['http://station.example', 'https://station.example/share', 'https://u:p@station.example', 7, null]) expect(() => extensionManifest(of({ station })), String(station)).toThrow(/station/)
})

it('refuses a feature that sets the identity or a file the shell owns', () => {
  const pack = part => chromiumPackage({ schema: 1, target: { platform: 'chromium' }, modules: [{ entry: 'a/index.js' }] },
    path => Buffer.from(path === 'a/index.json' ? JSON.stringify(part) : ''))
  expect(() => pack({ entry: 'a.js', manifest: { name: 'Mine' } })).toThrow(/cannot set name/)
  expect(() => pack({ entry: 'a.js', manifest: { host_permissions: ['<all_urls>'] } })).toThrow(/cannot set/)
  for (const entry of ['unsent.js', 'app.js', 'part-1.js']) expect(() => pack({ entry })).toThrow(/duplicate/)
  expect(pack({ entry: 'a.js' }).has('features.js')).toBe(true)
})

it('packs the shared files a feature names, and refuses one it does not name', () => {
  const pack = (shared, code) => {
    const files = { 'a/index.json': JSON.stringify({ entry: 'a.js', shared }), 'a/index.js': code, 'shared/contracts/media/someTable.mjs': 'export const x = 1' }
    return chromiumPackage({ schema: 1, target: { platform: 'chromium' }, modules: [{ entry: 'a/index.js' }] },
      path => files[path] ? Buffer.from(files[path]) : path.startsWith('__platforms/') ? Buffer.from('') : undefined)
  }
  const uses = "import { x } from '../../../shared/contracts/media/someTable.mjs'"
  const packed = pack(['contracts/media/someTable.mjs'], uses)
  expect(packed.get('a.js').toString()).toBe("import { x } from './shared-some-table.js'")
  expect(packed.get('shared-some-table.js').toString()).toBe('export const x = 1')
  expect(() => pack([], uses)).toThrow(/Unselected/)
  expect(() => pack(['contracts/media/none.mjs'], uses)).toThrow(/Missing/)
  expect(() => pack(['../secrets.mjs'], uses)).toThrow(/Invalid/)
})
