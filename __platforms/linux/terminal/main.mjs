import { app, BrowserWindow, Menu, session } from 'electron'
import { control } from './control.mjs'
import { hold, lock, mayUse, pageScale, policy, watchdog } from './policy.mjs'
import { station } from './station.mjs'
import { bringIn, carryOver } from './carry.mjs'
import { judge, PROBE } from './sound.mjs'
import { carrier, directions, routable, whereabouts } from './address.mjs'
import { join } from 'node:path'

const env = process.env
const config = policy({
  url: env.KIOSK_URL, ready: env.KIOSK_READY || undefined,
  timeout: env.KIOSK_TIMEOUT ? Number(env.KIOSK_TIMEOUT) : undefined,
  scale: env.KIOSK_SCALE ? Number(env.KIOSK_SCALE) : undefined,
})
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

/** Find the station by itself, with DNS as one way among others. */
async function route(store) {
  const target = routable(config.start)
  if (!target) return
  const where = whereabouts({ ...target, installed: env.KIOSK_ADDRESS || null, log,
    file: join(app.getPath('userData'), 'address.json') })
  const server = await carrier({ ...target, where })
  await store.setProxy({ mode: 'pac_script', pacScript: directions(target.host, server.address().port) })
}

function start() {
  Menu.setApplicationMenu(null)
  // Kept between starts: the page stores this display's identity and volume here.
  const store = session.fromPartition('persist:terminal')
  // Station tells its own displays from other browsers by this name.
  store.setUserAgent(store.getUserAgent().replace(/ (Electron|dayside-terminal)\/\S+/g, '') + ' DaysideTerminal/1')
  store.setPermissionRequestHandler((_contents, permission, done, details) =>
    done(mayUse(config, permission, details.securityOrigin || details.requestingUrl)))
  store.setPermissionCheckHandler((_contents, permission, origin) => mayUse(config, permission, origin))
  store.on('will-download', event => event.preventDefault())
  store.webRequest.onBeforeRequest((details, done) =>
    done({ cancel: details.resourceType === 'mainFrame' && details.url !== carrying && !config.allowed(details.url) }))
  let carrying = null

  const identity = station({ origin: new URL(config.start).origin, file: join(app.getPath('userData'), 'station.json'),
    setCookie: cookie => store.cookies.set(cookie), log,
    // By the window's own route, so it too works with no DNS.
    fetch: (url, options) => store.fetch(url, { ...options, credentials: 'omit' }) })
  const secure = config.start.startsWith('https://')

  let win = null, shown = true, healthy = false, probing = false
  const watch = watchdog(config.timeout, () => { log('page is not healthy; starting it again'); open() })

  function open() {
    const previous = win
    healthy = probing = false
    shown = true
    const next = win = new BrowserWindow({
      kiosk: true, fullscreen: true, frame: false, autoHideMenuBar: true, backgroundColor: '#000000',
      webPreferences: {
        session: store, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false,
        devTools: false, navigateOnDragDrop: false, backgroundThrottling: false, spellcheck: false,
      },
    })
    next.setVisibleOnAllWorkspaces(true)
    hold(next, () => quitting || !shown || win !== next)
    const contents = next.webContents
    lock(contents, config)
    contents.on('render-process-gone', (_event, { reason }) => {
      if (win === next && !contents.isDestroyed()) {
        log('page process ended:', reason)
        setTimeout(() => { if (win === next) watch.failed() }, 1000)
      }
    })
    contents.on('did-navigate-in-page', (_event, url, main) => {
      if (main && win === next && !config.allowed(url)) watch.failed()
    })
    contents.on('did-finish-load', () => contents.setVisualZoomLevelLimits(1, 1).catch(() => {}))
    contents.loadURL(config.start, { extraHeaders: 'Cache-Control: no-cache\n' }).catch(error => log('load failed:', error.code))
    previous?.destroy()
  }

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

  const actions = {
    status: () => ({ healthy, shown, open: win !== null, url: win?.webContents.getURL() ?? null, gpu: app.getGPUFeatureStatus() }),
    reload() {
      if (!win || !healthy) return watch.failed()
      show()
      healthy = false
      win.webContents.reloadIgnoringCache()
    },
    // Come to the front, or open again after `close`.
    show: () => win ? show() : watch.failed(),
    // Step aside for the desktop underneath, or come back.
    desktop() {
      if (!win) return watch.failed()
      if (!shown) return show()
      shown = false
      win.hide()
    },
    // Stay closed, with the page unloaded, until another command or a restart.
    close() {
      const old = win
      win = null
      shown = healthy = false
      old?.destroy()
    },
    // Whether sound still advances. Skipped while the page is not ready.
    sound: async () => win && healthy ? judge(await win.webContents.executeJavaScript(PROBE, true)) : { state: 'skipped' },
    // Pairing, for an installer on this machine. Shown pages pick it up when they load again.
    ...(secure && { 'station/check': identity.check, 'station/offer': identity.offer, 'station/accept': identity.accept }),
  }
  function show() {
    shown = true
    win.show()
    win.setKiosk(true)
    win.focus()
  }

  control(env.KIOSK_SOCKET, actions).on('error', error => { log(error.message); app.exit(1) })
  const files = app.getPath('userData')
  // The page asks for household information as soon as it opens, so sign in first.
  if (secure) route(store).catch(error => log('using DNS:', error.message))
    .then(() => bringIn({ file: join(files, 'import.json'), to: config.start, run: aside, log }))
    .catch(error => log('settings not imported:', error.message))
    .then(() => carryOver({ from: env.KIOSK_PREVIOUS_URL, to: config.start, file: join(files, 'carried.json'), run: aside, log }))
    .catch(error => log('saved settings not copied:', error.message))
    .then(() => identity.keep()).catch(error => log(error.message)).finally(open)
  else open()

  setInterval(() => {
    if (!win) return
    watch.tick()
    const contents = win?.webContents
    if (!contents || probing) return
    if (contents.isLoadingMainFrame()) { healthy = false; return }
    probing = true
    contents.executeJavaScriptInIsolatedWorld(1001, [{ code: '!!document.querySelector(' + JSON.stringify(config.ready) + ')' }])
      .catch(() => false).then(ok => {
        if (contents !== win?.webContents) return
        probing = false
        if (ok && !healthy) log('page is ready')
        healthy = ok
        if (ok) watch.healthy()
      })
  }, 1500)
}
