// @vitest-environment dayside-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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
  const source = 'export const APP_REGISTRY = { videocall: {}, videocall: {} }'
  expect(screenApplicationsFromSource(source).opaque).toEqual([{ reason: 'dynamic_screen_app' }])
})

it('observes the actual browser launch module and rejects substituted imports', () => {
  const file = resolve('frontend/src/lib/appRegistry.js')
  const source = readFileSync(file, 'utf8')
  const seen = screenApplicationsFromSource(source, file)
  expect(seen.ids).toContain('videocall')
  expect(seen.opaque).toEqual([])
  expect(screenApplicationsFromSource(source.replace('generated/launches.mjs', 'other.mjs'), file).opaque).not.toEqual([])
  expect(screenApplicationsFromSource(source.replace('= launches;', '= other;'), file).opaque).not.toEqual([])
})
