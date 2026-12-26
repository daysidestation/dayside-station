import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

const READ = 'JSON.stringify(Object.entries(localStorage))'
const add = saved => `{ let added = 0
  for (const [key, value] of ${JSON.stringify(saved)}) if (localStorage.getItem(key) === null) { localStorage.setItem(key, value); added += 1 }
  added }`

/** Adds settings exported from another browser, once. The file is kept, renamed. */
export async function bringIn({ file, to, run, log = () => {} }) {
  if (!existsSync(file)) return false
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  const added = await run(new URL(to).origin + '/build.txt', add(saved))
  renameSync(file, file + '.done')
  log('kept', added, 'of', saved.length, 'imported settings')
  return true
}

/**
 * Copies what pages saved under the display's previous address to its new one,
 * once. A browser keeps such things apart by address, so without this a display
 * that moves loses game progress and volume. Nothing at the old address changes,
 * and nothing already saved at the new one is replaced.
 *
 * `run(url, code)` opens the page and answers with the code's result.
 */
export async function carryOver({ from, to, file, run, log = () => {} }) {
  if (!from) return false
  const [previous, current] = [from, to].map(url => new URL(url).origin)
  if (previous === current) return false
  const done = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  if (done.from === previous && done.to === current) return false
  // A small page with no program of its own, so nothing is saved while copying.
  const saved = JSON.parse(await run(previous + '/build.txt', READ))
  const added = saved.length ? await run(current + '/build.txt', add(saved)) : 0
  writeFileSync(file, JSON.stringify({ from: previous, to: current }))
  log('kept', added, 'of', saved.length, 'saved settings from', previous)
  return true
}
