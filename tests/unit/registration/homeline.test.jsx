// @vitest-environment dayside-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mergeRows } from '../../../shared/registration/generated/legacy.mjs'
import { screenApplicationsFromSource } from '../../../frontend/scripts/browser-route-inventory.mjs'
import { expect, it } from 'vitest'
import { observe } from './observe.mjs'
import baseline from './baseline.json'
import { launcherLabelForPath } from '../../../frontend/src/lib/ui/chrome/useAppLauncher.js'
import { loadForPath } from '../../../frontend/src/composition/generated/loaders.mjs'
import { getApp } from '../../../frontend/src/lib/appRegistry.js'
import { FEATURES } from '../../../__backend/src/5_composition/featureCatalog.mjs'

it('maps native and web calls to one identity', async () => {
  expect(launcherLabelForPath('/call')).toBe('Connect')
  expect(loadForPath('/call')).toBeTypeOf('function')
  expect(loadForPath('/calling')).toBeUndefined()
  expect(loadForPath('/call')).toBe(loadForPath('/connect/call/tv%202'))
  expect(getApp('videocall').param).toEqual({name:'device'})
  expect(FEATURES.find(x => x.id==='homeline')).toEqual(baseline.features.find(x => x.id==='homeline'))
  expect(await observe()).toEqual(baseline)
})

it('rejects overlapping registrations', () => {
  const row = { id: 'connect', order: 3 }
  expect(() => mergeRows([row], [row], app => app.id, app => app.order)).toThrow(/connect/)
})

it('observes the actual browser launch module and rejects substituted imports', () => {
  const file = resolve('frontend/src/lib/appRegistry.js')
  const source = readFileSync(file, 'utf8')
  const seen = screenApplicationsFromSource(source, file)
  expect(seen.ids).toContain('videocall')
  expect(seen.opaque).toEqual([])
  for (const path of ['generated/launches.mjs', 'generated/legacy.mjs']) {
    expect(screenApplicationsFromSource(source.replace(path, 'other.mjs'), file).opaque).not.toEqual([])
  }
})
