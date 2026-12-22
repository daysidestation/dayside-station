import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { readStates, sources, sourceState, turnOff, turnOn } from './activity-sources.js'

function fakeBrowser({ grant = true } = {}) {
  const held = new Set()
  let stored = {}
  return {
    held, stored: () => stored,
    storage: { local: { get: async () => stored, set: async value => { stored = { ...stored, ...value } } } },
    permissions: {
      contains: async ({ permissions }) => permissions.every(p => held.has(p)),
      request: async ({ permissions }) => { if (grant) permissions.forEach(p => held.add(p)); return grant },
      remove: async ({ permissions }) => { permissions.forEach(p => held.delete(p)); return true },
    },
  }
}
const time = { id: 'time', available: true, permissions: ['tabs', 'idle'] }
const titles = { id: 'titles', available: true, permissions: ['tabs'] }
const list = [time, titles]

it('ships placeholders only, and declares exactly the access they name', () => {
  const { manifest } = JSON.parse(readFileSync(new URL('./index.json', import.meta.url)))
  expect(sources.filter(s => s.available)).toEqual([])
  expect(manifest.optional_permissions).toEqual([...new Set(sources.flatMap(s => s.permissions))].sort())
  expect(manifest).not.toHaveProperty('host_permissions')
})

it('refuses to turn on a placeholder without asking the browser', async () => {
  const browser = fakeBrowser()
  await expect(turnOn(browser, sources[0])).rejects.toThrow(/not available/)
  expect(browser.held.size).toBe(0)
  expect(browser.stored()).toEqual({})
})

it('runs only when both the person and the browser allow it', async () => {
  expect(sourceState(time, false, true)).toBe('off')
  expect(sourceState(time, true, false)).toBe('needs-permission')
  expect(sourceState(time, true, true)).toBe('running')
  const refused = fakeBrowser({ grant: false })
  expect(await turnOn(refused, time, list)).toBe('off')
  const browser = fakeBrowser()
  expect(await turnOn(browser, time, list)).toBe('running')
  browser.held.delete('idle')
  expect((await readStates(browser, list))[0].state).toBe('needs-permission')
})

it('gives back access on turning off, keeping what another source still uses', async () => {
  const browser = fakeBrowser()
  await turnOn(browser, time, list)
  await turnOn(browser, titles, list)
  await turnOff(browser, time, list)
  expect([...browser.held]).toEqual(['tabs'])
  expect((await readStates(browser, list)).map(r => r.state)).toEqual(['off', 'running'])
  await turnOff(browser, titles, list)
  expect(browser.held.size).toBe(0)
})
