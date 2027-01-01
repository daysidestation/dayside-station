import { hold, keepsFront, lock, touch, watchdog } from './policy.mjs'
import { judge, PROBE } from './sound.mjs'

/**
 * One full-screen page: its window, whether it works, and starting it again when it does not.
 *
 * `Window` is Electron's BrowserWindow. `place()` puts the window on its own output, for a terminal with more than one.
 * Without it, the window is full screen wherever the desktop opens it. Call `tick()` every second or two.
 * `person()` hears of input on the screen, and answers true when it was the station's operator and not somebody there.
 */
export function screen({ name, Window, store, config, place = null, log = () => {}, quitting = () => false, clock = Date.now, front = keepsFront(process.env, place), person = () => false }) {
  const title = 'dayside-' + name
  const look = `({ ready: !!document.querySelector(${JSON.stringify(config.ready)}), mark: document.documentElement.dataset.companion ?? null })`
  let win = null, shown = true, healthy = false, probing = false, mark = null, lastInputAt = null, lastSound = null
  let muted = false, hushed = false, resting = false, covered = false, placed = false, placing = false, misses = 0
  const watch = watchdog(config.timeout, () => { log('page is not healthy; starting it again'); open() }, clock())

  function open() {
    const previous = win
    healthy = probing = placed = false
    mark = null
    shown = true
    const next = win = new Window({
      // Full screen comes with the placing: on the wrong output it would push out the other window.
      title, kiosk: !place, fullscreen: !place, frame: false, autoHideMenuBar: true, backgroundColor: '#000000',
      webPreferences: {
        session: store, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false,
        devTools: false, navigateOnDragDrop: false, backgroundThrottling: false, spellcheck: false,
      },
    })
    // The display part finds the window by its title.
    next.on('page-title-updated', event => event.preventDefault())
    next.setVisibleOnAllWorkspaces(true)
    hold(next, () => quitting() || !shown || win !== next, place && (() => { placed = false }))
    if (front) next.on('blur', () => setTimeout(comeBack, 200))
    const contents = next.webContents
    if (muted || hushed) contents.setAudioMuted(true)
    lock(contents, config)
    contents.on('render-process-gone', (_event, { reason }) => {
      if (win === next && !contents.isDestroyed()) {
        log('page process ended:', reason)
        mark = null
        setTimeout(() => { if (win === next) watch.failed(clock()) }, 1000)
      }
    })
    contents.on('did-navigate-in-page', (_event, url, main) => {
      if (main && win === next && !config.allowed(url)) watch.failed(clock())
    })
    contents.on('input-event', (_event, { type }) => { if (touch(type) && !person()) lastInputAt = new Date().toISOString() })
    contents.on('did-finish-load', () => contents.setVisualZoomLevelLimits(1, 1).catch(() => {}))
    contents.loadURL(config.start, { extraHeaders: 'Cache-Control: no-cache\n' }).catch(error => log('load failed:', error.code))
    previous?.destroy()
    settle()
  }

  /** Puts the window where it belongs, until that has worked. Under a mirror it waits. */
  async function settle() {
    if (!place || !win || !shown || placed || placing || covered) return
    const target = win
    placing = placed = true
    try {
      await place(title)
      misses = 0
    } catch (error) {
      placed = false
      // A new window needs a moment. An output that is not there is said once.
      if (++misses === 5) log('not on its output:', error.message)
    }
    placing = false
    if (win !== target) placed = false
  }

  /** Only `desktop` and `close` put the app away. Whatever else came in front of it, a gesture or a program, goes behind it. */
  function comeBack() {
    if (!front || !win || !shown || quitting() || win.isFocused()) return
    win.show()
    win.setKiosk(true)
    win.moveTop()
    win.focus()
  }

  function show() {
    shown = true
    win.show()
    if (place) { placed = false; settle(); return }
    win.setKiosk(true)
    win.focus()
  }

  async function probe() {
    watch.tick(clock())
    const contents = win?.webContents
    if (!contents || probing) return
    if (contents.isLoadingMainFrame()) { healthy = false; mark = null; return }
    probing = true
    const seen = await contents.executeJavaScriptInIsolatedWorld(1001, [{ code: look }]).catch(() => null)
    if (contents !== win?.webContents) return
    probing = false
    // A display that sleeps shrinks its window to nothing, so there any answer will do.
    const ok = seen !== null && (seen.ready || resting)
    if (ok && !healthy) log('page is ready')
    healthy = ok
    mark = ok ? seen.mark : null
    if (ok) watch.healthy(clock())
  }

  return {
    name: title, open,
    get healthy() { return healthy },
    get mark() { return mark },
    get lastInputAt() { return lastInputAt },
    get sounding() { return win?.webContents.isCurrentlyAudible() ?? false },
    async tick() { comeBack(); if (win) await Promise.all([settle(), probe()]) },
    /** This page's part of the health in a report. */
    health: () => [
      { id: 'page', state: healthy ? 'ok' : 'warn', detail: !win ? 'closed' : !healthy ? 'not ready' : !shown ? 'behind the desktop' : resting ? 'display asleep' : undefined },
      ...(lastSound ? [{ id: 'sound', state: lastSound.state === 'ok' ? 'ok' : 'failed', detail: lastSound.state }] : []),
    ],
    status: () => ({ healthy, shown, open: win !== null, url: win?.webContents.getURL() ?? null }),
    mute(on) { muted = on; win?.webContents.setAudioMuted(muted || hushed) },
    /** No sound while the operator looks at a page, whichever screen is in charge. */
    hush(on) { hushed = on; win?.webContents.setAudioMuted(muted || hushed) },
    get contents() { return win?.webContents ?? null },
    /** Shows another page in the same window. `before` runs when the old one is gone and nothing of the new one is asked for yet. */
    async load(url, before = null) {
      if (!win) open()
      show()
      healthy = false
      mark = null
      const { webContents } = win
      if (before) { await webContents.loadURL('about:blank'); await before() }
      watch.healthy(clock())
      await webContents.loadURL(url, { extraHeaders: 'Cache-Control: no-cache\n' })
    },
    /** Its display is asleep. */
    rest(on) { resting = on },
    /** Another program is in front of it on its display. */
    cover(on) { covered = on; placed = false },
    reload() {
      if (!win || !healthy) return watch.failed(clock())
      show()
      healthy = false
      mark = null
      win.webContents.reloadIgnoringCache()
    },
    // Come to the front, or open again after `close`.
    show: () => win ? show() : watch.failed(clock()),
    // Step aside for the desktop underneath, or come back.
    desktop() {
      if (!win) return watch.failed(clock())
      if (!shown) return show()
      shown = false
      win.hide()
    },
    // Stay closed, with the page unloaded, until another command or a restart.
    close() {
      const old = win
      win = null
      shown = healthy = false
      mark = null
      old?.destroy()
    },
    // Whether sound still advances. Skipped while the page is not ready, or has no sound to give.
    async sound() {
      if (!win || !healthy || muted || hushed) return { state: 'skipped' }
      return lastSound = judge(await win.webContents.executeJavaScript(PROBE, true))
    },
  }
}
