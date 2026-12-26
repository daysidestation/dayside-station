import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, it, onTestFinished } from 'vitest'
import { bringIn, carryOver } from '../../../__platforms/linux/terminal/carry.mjs'

const from = 'https://old.example/fitness', to = 'https://new.example/fitness'

/** Pages with separate storage per address, as in a browser. */
function browser(pages) {
  const storage = Object.fromEntries(Object.entries(pages).map(([origin, saved]) => [origin, Object.assign(Object.create({
    getItem(key) { return Object.hasOwn(this, key) ? this[key] : null }, setItem(key, value) { this[key] = value },
  }), saved)]))
  const visits = []
  return { storage, visits, run: async (url, code) => {
    visits.push(url)
    if (!storage[new URL(url).origin]) throw new Error('not reached')
    return runInNewContext(code, { localStorage: storage[new URL(url).origin] })
  } }
}

it('copies saved progress once, replaces nothing, and leaves the old address as it was', async () => {
  const root = mkdtempSync(join(tmpdir(), 'carry-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'carried.json')
  const old = { checkpoint: '{"act":3,"name":"</script>\u2028"}', volume: '40' }
  const { storage, visits, run } = browser({ 'https://old.example': old, 'https://new.example': { volume: '70' } })
  expect(await carryOver({ from, to, file, run })).toBe(true)
  expect({ ...storage['https://new.example'] }).toEqual({ checkpoint: old.checkpoint, volume: '70' })
  expect({ ...storage['https://old.example'] }).toEqual(old)
  storage['https://old.example'].later = '1'
  expect(await carryOver({ from, to, file, run })).toBe(false)
  expect(visits).toEqual(['https://old.example/build.txt', 'https://new.example/build.txt'])
})

it('does nothing without a move, and tries again when the old address did not answer', async () => {
  const root = mkdtempSync(join(tmpdir(), 'carry-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'carried.json')
  const { run, visits } = browser({ 'https://new.example': {} })
  expect(await carryOver({ to, file, run })).toBe(false)
  expect(await carryOver({ from: to + '/other', to, file, run })).toBe(false)
  expect(visits).toEqual([])
  await expect(carryOver({ from, to, file, run })).rejects.toThrow('not reached')
  expect(existsSync(file)).toBe(false)
})

it('reads an exported file once, replaces nothing, and tries again after a failure', async () => {
  const root = mkdtempSync(join(tmpdir(), 'carry-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'import.json')
  writeFileSync(file, JSON.stringify([['volume', '40'], ['at', '12']]))
  await expect(bringIn({ file, to, run: async () => { throw new Error('offline') } })).rejects.toThrow('offline')
  const { storage, run } = browser({ 'https://new.example': { volume: '70' } })
  expect(await bringIn({ file, to, run })).toBe(true)
  expect({ ...storage['https://new.example'] }).toEqual({ volume: '70', at: '12' })
  expect(await bringIn({ file, to, run })).toBe(false)
})
