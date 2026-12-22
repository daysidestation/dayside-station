import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { registry } from '../../../tools/device/registry.mjs'
import { build } from '../../../tools/device/build.mjs'
import { expect, it } from 'vitest'
import { extensionManifest } from '../../../tools/device/adapters/chromium.mjs'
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
  expect(full.permissions).toEqual(['activeTab', 'contextMenus', 'storage'])
  expect(full.options_page).toBe('options.html')
  expect(full.content_scripts).toEqual([{
    matches: ['https://www.youtube.com/*', 'https://music.youtube.com/*'], js: ['youtube.js']
  }])
})

it('removes optional files and registration on rebuild and detects a changed worker', async ctx => {
  const out = mkdtempSync(join(tmpdir(), 'mv3-'))
  ctx.onTestFinished(() => rmSync(out, { recursive: true, force: true }))
  const adapter = registry.get('chromium').adapter
  const full = await build(select('youtube'), adapter, out)
  expect(full.modules).toHaveLength(2)
  const reduced = await build(select('share'), adapter, out)
  expect(reduced.modules).toEqual(['app/household/share/share'])
  expect(execFileSync('unzip', ['-p', reduced.path]).toString()).not.toMatch(/youtube/i)
  writeFileSync(join(dirname(reduced.path), 'worker.js'), '')
  execFileSync('zip', ['-q', reduced.path, 'worker.js'], { cwd: dirname(reduced.path) })
  expect(() => adapter.inspectArtifact(reduced.path)).toThrow(/Invalid extension file/)
})
