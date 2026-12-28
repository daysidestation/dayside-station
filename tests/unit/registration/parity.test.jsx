// @vitest-environment dayside-dom
import { expect, it } from 'vitest'
import { observe } from './observe.mjs'
import baseline from './baseline.json'
import { SCREEN_APP_IDS, SCREEN_APP_DEFINITIONS } from '../../../__capabilities/screen-host/portable/appIds.mjs'
import { FEATURES } from '../../../__backend/src/5_composition/featureCatalog.mjs'
import { APP_REGISTRY } from '../../../frontend/src/lib/appRegistry.js'
import { launches } from '../../../frontend/src/composition/generated/launches.mjs'
import { launchDefinitions } from '../../../shared/registration/generated/catalog.mjs'

it('has no lost or double-owned registrations', async () => {
  expect(await observe()).toEqual(baseline)
  expect(new Set(SCREEN_APP_IDS).size).toBe(16)
  expect(FEATURES.map(x => x.id)).toEqual(baseline.features.map(x => x.id))
  expect(SCREEN_APP_DEFINITIONS).toEqual(baseline.definitions)
  expect(APP_REGISTRY).toBe(launches)
  expect(SCREEN_APP_DEFINITIONS).toBe(launchDefinitions)
})
