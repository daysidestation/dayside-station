// @vitest-environment dayside-dom
import { expect, it } from 'vitest'
import { observe } from './observe.mjs'
import baseline from './baseline.json'

it('captures shipped behavior', async () => {
  const seen = await observe()
  expect(seen).toEqual(baseline)
  expect(seen.features).toHaveLength(23)
  expect(Object.keys(seen.definitions)).toHaveLength(18)
  expect(seen.routes).toHaveLength(172)
})
