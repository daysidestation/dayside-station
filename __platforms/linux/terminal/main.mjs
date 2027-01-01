import { app, BrowserWindow, Menu, session } from 'electron'
import { control } from './control.mjs'
import { mayUse, pageScale, policy } from './policy.mjs'
import { station } from './station.mjs'
import { bringIn, carryOver } from './carry.mjs'
import { screen } from './screen.mjs'
import { hands } from './hands.mjs'
import { display, sidecar, together } from './pair.mjs'
import { carrier, directions, routable, whereabouts } from './address.mjs'
import { machine } from './machine.mjs'
import { readHardware } from './hardware.mjs'
import { hardwareCommands } from './hardwareCommands.mjs'
import { reporter } from './reporter.mjs'
import { updates } from './update.mjs'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const env = process.env
const common = {
  timeout: env.KIOSK_TIMEOUT ? Number(env.KIOSK_TIMEOUT) : undefined,
  scale: env.KIOSK_SCALE ? Number(env.KIOSK_SCALE) : undefined,
}
const config = policy({ ...common, url: env.KIOSK_URL, ready: env.KIOSK_READY || undefined })
const log = (...parts) => console.log('[terminal]', ...parts)

for (const [name, value] of Object.entries({
  'autoplay-policy': 'no-user-gesture-required',
  'overscroll-history-navigation': '0',
  'enable-features': 'AcceleratedVideoDecodeLinuxGL,AcceleratedVideoDecodeLinuxZeroCopyGL,VaapiIgnoreDriverChecks',
})) app.commandLine.appendSwitch(name, value)
if (pageScale(env)) app.commandLine.appendSwitch('force-device-scale-factor', pageScale(env))
app.commandLine.appendSwitch('ignore-gpu-blocklist')
app.enableSandbox()

if (!app.requestSingleInstanceLock()) app.exit(1)
app.on('window-all-closed', () => {})
let quitting = false
app.on('before-quit', () => { quitting = true })
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { quitting = true; app.exit(0) })

// Electron becomes ready only after this file has loaded, so nothing here may wait for it.
app.whenReady().then(start).catch(error => { log(error.message); app.exit(1) })

/** Find the station by itself, with DNS as one way among others. Answers the proxy rules for it. */
async function route() {
  const target = routable(config.start)
  if (!target) return null
  const where = whereabouts({ ...target, installed: env.KIOSK_ADDRESS || null, log,
    file: join(app.getPath('userData'), 'address.json') })
  const server = await carrier({ ...target, where })
  return { mode: 'pac_script', pacScript: directions(target.host, server.address().port) }
}

/** The second screen's settings. One that is wrong leaves the first screen as it is. */
function desk() {
  const found = sidecar(env)
  if (!found) return null
  try { return { ...found, config: policy({ ...common, url: found.url, ready: found.ready }) } } catch (error) {
    log('no second screen:', error.message)
    return null
  }
}

/** One screen with its own storage, sign-in and reports. `output` only when it is not the first. */
function unit({ name, config, partition, files, place, output, way, displays, heard }) {
  const say = output ? (...parts) => log(name + ':', ...parts) : log
  // Kept between starts: the page stores this display's identity and volume here.
  const store = session.fromPartition(partition)
  // Station tells its own displays from other browsers by this name.
  store.setUserAgent(store.getUserAgent().replace(/ (Electron|dayside-terminal)\/\S+/g, '') + ' DaysideTerminal/1')
  store.setPermissionRequestHandler((_contents, permission, done, details) =>
    done(mayUse(config, permission, details.securityOrigin || details.requestingUrl)))
  store.setPermissionCheckHandler((_contents, permission, origin) => mayUse(config, permission, origin))
  store.on('will-download', event => event.preventDefault())
  store.webRequest.onBeforeRequest((details, done) =>
    done({ cancel: details.resourceType === 'mainFrame' && details.url !== carrying && details.url !== 'about:blank' && !config.allowed(details.url) || operator.stops(details) }))
  let carrying = null

  // By the window's own route, so it too works with no DNS.
  const fetch = (url, options) => store.fetch(url, { ...options, credentials: 'omit' })
  const identity = station({ origin: config.origin, file: join(files, 'station.json'), setCookie: cookie => store.cookies.set(cookie), log: say, fetch })
  const secure = config.start.startsWith('https://')
  const page = screen({ name, Window: BrowserWindow, store, config, place, log: say, quitting: () => quitting,
    person: () => { if (operator.busy) return true; operator.person()?.catch(error => say(error.message)); return false } })
  const operator = hands({ config, contents: () => page.contents, load: page.load, ready: () => ready(30_000, 0), hush: page.hush, log: say })
  const tick = () => { operator.tick()?.catch(error => say(error.message)); return page.tick() }

  /** Runs code on a page nobody sees. */
  async function aside(url, code) {
    const hidden = new BrowserWindow({ show: false, webPreferences: { session: store, sandbox: true, contextIsolation: true, nodeIntegration: false } })
    const limit = setTimeout(() => hidden.destroy(), 15_000)
    try {
      carrying = url
      await hidden.loadURL(url)
      return await hidden.webContents.executeJavaScript(code)
    } finally {
      carrying = null
      clearTimeout(limit)
      if (!hidden.isDestroyed()) hidden.destroy()
    }
  }

  const { reload, show, desktop, close, sound } = page
  let calls = null
  const actions = {
    status: () => ({ ...page.status(), reportedAt: calls?.reportedAt ?? null, gpu: app.getGPUFeatureStatus() }), reload, show, desktop, close, sound,
    // Pairing, for an installer on this machine. Shown pages pick it up when they load again.
    ...(secure && { 'station/check': identity.check, 'station/offer': identity.offer, 'station/accept': identity.accept }),
  }

  /** Waits for the page to work again, after something that takes it away. */
  async function ready(limit = 60_000, first = 2000) {
    await sleep(first)
    for (const end = Date.now() + limit; Date.now() < end; await sleep(500)) if (page.healthy) return { healthy: true }
    throw new Error('the page did not become ready')
  }

  // Tell the station how this display is, and take its commands from there.
  function report() {
    if (!env.DAYSIDE_RELEASE) return
    const here = machine({ release: env.DAYSIDE_RELEASE })
    const hardware = !output && existsSync(join(env.DAYSIDE_RELEASE, 'units/dayside-hardware.service'))
    const startedAt = new Date().toISOString()
    const pending = join(files, 'restart.json')
    // One package is for the whole machine, so only the first screen takes it.
    const packages = output ? null : updates({ fetch: async digest => fetch(config.origin + '/api/v1/device/station/package', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(300_000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await identity.bearer() }, body: JSON.stringify({ digest }) }) })
    calls = reporter({ origin: config.origin, bearer: identity.bearer, log: say, fetch, heard,
      read: async () => ({
        ...(hardware && { hardware: await readHardware({ release: env.DAYSIDE_RELEASE }) }),
        build: here.build, bootedAt: here.bootedAt, startedAt, vitals: here.vitals(),
        use: { lastInputAt: page.lastInputAt, sounding: page.sounding },
        endpoints: [{ id: 'main', screen: true, player: true }],
        ...(packages && { update: await packages.last() }),
        ...(displays && { displays: here.displays(env) }),
        // The machine's own services are in the first screen's report.
        health: [...page.health(), ...(output ? [] : await here.health())],
      }),
      commands: {
        ...(hardware && hardwareCommands(env.DAYSIDE_RELEASE)),
        ...(packages?.ready && { update: packages.update }),
        reload() { reload(); return ready() },
        show() { show(); return ready() },
        sound,
        ...operator.commands,
        screenshot: () => here.screenshot(output),
        logs: ({ lines }) => here.logs(Math.max(1, Math.min(500, Math.trunc(lines) || 100))),
        // Answered by the next start, once the page works: only that shows it came back.
        restart(_params, id) {
          writeFileSync(pending, JSON.stringify({ id }))
          quitting = true
          app.exit(0)
          return new Promise(() => {})
        },
      } })
    if (existsSync(pending)) {
      const { id } = JSON.parse(readFileSync(pending, 'utf8'))
      unlinkSync(pending)
      ready().then(result => calls.answer({ id, ok: true, result }), error => calls.answer({ id, ok: false, error: error.message })).finally(() => calls.keep())
    } else calls.keep()
  }

  function begin() {
    // The page asks for household information as soon as it opens, so sign in first.
    if (secure) way().then(rules => rules && store.setProxy(rules)).catch(error => say('using DNS:', error.message))
      .then(() => bringIn({ file: join(files, 'import.json'), to: config.start, run: aside, log: say }))
      .catch(error => say('settings not imported:', error.message))
      .then(() => carryOver({ from: output ? undefined : env.KIOSK_PREVIOUS_URL, to: config.start, file: join(files, 'carried.json'), run: aside, log: say }))
      .catch(error => say('saved settings not copied:', error.message))
      .then(() => identity.keep()).catch(error => say(error.message)).finally(() => {
        page.open()
        try { report() } catch (error) { say('not reporting:', error.message) }
      })
    else page.open()
  }
  return { page, actions, begin, tick }
}

/** Copies the first output to the second, with the package's mirror program. */
function mirroring(to) {
  let child = null
  return {
    start(ended) {
      const mine = child = spawn('bash', [join(env.DAYSIDE_RELEASE, 'second-output/mirror.sh')], { stdio: 'inherit', env: { ...env, MIRROR_TO: to } })
      // One that cannot start says `error` and no `exit`.
      for (const event of ['error', 'exit']) mine.once(event, () => { if (child === mine) child = null; ended() })
    },
    async stop() {
      const mine = child
      if (!mine) return
      await new Promise(done => { mine.once('exit', done); mine.kill() })
    },
  }
}

function start() {
  Menu.setApplicationMenu(null)
  const files = app.getPath('userData')
  let found = null
  const way = () => found ??= route()
  const beside = desk()
  if (!beside) {
    const { actions, begin, tick } = unit({ name: 'main', config, partition: 'persist:terminal', files, way, displays: true })
    listen(actions)
    begin()
    setInterval(tick, 1500)
    return
  }

  const call = display(join(env.DAYSIDE_RELEASE, 'display/display.sh'))
  // Placing a window can move the keys, so give them back.
  const place = output => async title => { await call('place', title, output); await two.refocus() }
  const first = unit({ name: 'main', config, partition: 'persist:terminal', files, way, displays: true,
    place: place(env.KIOSK_OUTPUT), heard: answer => { two.heard(answer) } })
  const own = join(files, 'second')
  mkdirSync(own, { recursive: true })
  const second = unit({ name: 'second', config: beside.config, partition: 'persist:second', files: own, way,
    place: place(beside.output), output: beside.output })
  const two = together({ first: first.page, second: second.page, tv: env.TV_DISPLAY, log, mirror: mirroring(beside.output),
    power: on => call('power', beside.output, on), focus: title => call('focus', title) })
  listen({ ...first.actions, status: () => ({ ...first.actions.status(), second: second.page.status() }) }, { second: second.actions })
  two.step()
  first.begin()
  second.begin()
  setInterval(() => { first.tick() }, 1500)
  setInterval(() => { second.tick().then(two.step) }, 1500)
}

function listen(...screens) {
  control(env.KIOSK_SOCKET, ...screens).on('error', error => { log(error.message); app.exit(1) })
}
