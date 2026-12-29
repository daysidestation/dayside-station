// @vitest-environment dayside-dom
import { expect, it } from 'vitest'
import { matchWebApp } from '../../../frontend/src/composition/generated/directory.mjs'
import { observe } from './observe.mjs'
import baseline from './baseline.json'

it('resolves same-component and redirect aliases', async () => {
  expect(matchWebApp('/budget').id).toBe('finance')
  expect(matchWebApp('/finance').home).toBe('/finances')
  expect(matchWebApp('/showrunner').id).toBe('showrunner')
  expect(matchWebApp('/showtime').id).toBe('showrunner')
  expect(matchWebApp('/media/channels/foo')).toBeUndefined()
  expect(await observe()).toEqual(baseline)
})
