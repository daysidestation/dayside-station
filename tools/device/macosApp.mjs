// Builds the Mac menu bar app from one app profile. A profile names the
// features, links and reminder times. It holds no credentials.
//
//   node tools/device/macosApp.mjs companion --profiles __platforms/macos/examples --out DIR
//
// Add `--pair FLEET --screen ID` to have the app paired with the station as that screen before it is installed.
// The key is made on this Mac and stays here: build on the Mac that will run the app.
import { execFile, execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve as absolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify } from 'node:util'
import { parse } from 'yaml'
import { pairScreens } from '../cli/pair-screens.cli.mjs'
import { macAdapter } from './adapters/macos.mjs'
import { build } from './build.mjs'
import { discover, isMap } from './discover.mjs'
import { readDevice } from './inventoryReader.mjs'
import { resolve } from './resolve.mjs'

const project = fileURLToPath(new URL('../../', import.meta.url))
const filled = value => typeof value === 'string' && Boolean(value.trim())
const time = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
const check = (valid, message) => { if (!valid) throw new Error(message) }

// Feature names in an app profile map to the owner profiles that declare them.
const features = profiles => Object.fromEntries([...profiles]
  .filter(([, p]) => p.constraints.feature).map(([id, p]) => [p.constraints.feature, id]))

function origin(value) {
  let url
  try { url = new URL(value) } catch { return false }
  return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash && url.pathname === '/'
}

export function appProfile(record, capabilities) {
  const { id, label, serverURL, username, links = [], reminders = {} } = record
  check(record.version === 1, 'Expected app profile version 1')
  check(typeof id === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(id), 'Invalid app profile id')
  check(filled(label), 'Missing app label')
  check(serverURL === undefined || origin(serverURL), 'Use an HTTPS server origin')
  check(username === undefined || filled(username), 'Invalid username')
  check(Array.isArray(links) && links.every(link => filled(link?.label) && typeof link.path === 'string'
    && /^\/(?![/\\])/.test(link.path) && !/[\\\u0000-\u0020]/.test(link.path)), 'Invalid browser links')
  check(isMap(reminders), 'Invalid reminder times')
  const { lunch = '13:00', evening = '20:00' } = reminders
  check(time(lunch) && time(evening) && lunch < evening, 'Use ordered HH:mm reminder times')
  return { version: 1, id, label, capabilities, serverURL, username,
    links: links.map(({ label: name, path }) => ({ label: name, path })), reminders: { lunch, evening } }
}

/** What the app says it was built from. Uncommitted changes are marked, as the commit does not hold them. */
export function buildStamp(root, now = new Date(),
  git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()) {
  try {
    const commit = git('rev-parse', 'HEAD')
    const changed = git('status', '--porcelain', '--untracked-files=no')
    return { id: commit.slice(0, 10) + (changed ? '+changes' : ''), commit, builtAt: now.toISOString() }
  } catch { return null }
}

export function selectApp(id, profilesDir, root = project) {
  const profiles = discover(root, 'macos')
  const device = readDevice(id, { macosDir: profilesDir, aliases: { macos: features(profiles) } })
  const selection = resolve(device, profiles, new Map(), [])
  const profile = appProfile(device.record, selection.profiles.map(p => p.constraints.feature).filter(Boolean))
  const adapter = macAdapter(root, () => ({ bundleID: 'dev.daysidestation.desktop.' + profile.id, profile, build: buildStamp(root) }))
  return { selection, profile, adapter }
}

export async function buildApp(id, profilesDir, out, root = project) {
  const { selection, adapter } = selectApp(id, profilesDir, root)
  return build(selection, adapter, out)
}

/** Pairs the app just built, with the areas its row in the fleet file gives it. */
export async function pairBuilt(app, screen, fleet, run = promisify(execFile), log = console.error) {
  const row = fleet?.screens?.[screen]
  check(row?.mac, `${screen} has no mac row in the fleet file`)
  const failed = await pairScreens({ fleet: { ...fleet, screens: { [screen]: { ...row, mac: app } } },
    run: (command, args) => run(command, args, { timeout: 60_000 }), log })
  return !failed.length
}

if (process.argv[1] && absolute(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077)
  const { positionals: [id], values } = parseArgs({ allowPositionals: true,
    options: { profiles: { type: 'string' }, out: { type: 'string' }, pair: { type: 'string' }, screen: { type: 'string' } } })
  if (!id || !values.profiles || !values.out || !values.pair !== !values.screen) {
    console.error('Usage: node tools/device/macosApp.mjs ID --profiles DIR --out DIR [--pair FLEET --screen ID]')
    process.exit(2)
  }
  const { path, modules, digest } = await buildApp(id, absolute(values.profiles), absolute(values.out))
  const app = join(dirname(path), 'StationMenu.app')
  if (values.pair && !await pairBuilt(app, values.screen, parse(readFileSync(absolute(values.pair), 'utf8')))) process.exitCode = 1
  console.log(JSON.stringify({ path, app, modules, digest, ...(values.pair && { screen: values.screen, paired: !process.exitCode }) }, null, 2))
}
