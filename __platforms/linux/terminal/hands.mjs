import { setTimeout as sleep } from 'node:timers/promises'

/**
 * The station's operator at this screen: runs code in the page, presses, types, and opens a page to look at it.
 *
 * All of it comes over the terminal's own call to the station, which takes it only from the holder of the operator key.
 * Nobody at the screen and no page can reach it.
 *
 * A rehearsal is a page opened only to be looked at. It is muted, and what it would save or switch on over HTTP is
 * stopped here. So is what it sends over a live connection, but for what it needs to receive. The household's records
 * and devices stay as they are. `answers` puts made-up answers in the place of the station's,
 * `{ "/api/v1/…": body }`, which brings any page into any state. It ends with `home`, by itself when nothing was asked
 * for `REHEARSAL_MS`, and at once when somebody touches the screen. After that there is none for `THEIRS_MS`.
 */
export const REHEARSAL_MS = 180_000
export const THEIRS_MS = 300_000
const KEYS = { enter: 'Enter', ok: 'Enter', escape: 'Escape', tab: 'Tab', space: 'Space', backspace: 'Backspace', up: 'Up', down: 'Down', left: 'Left', right: 'Right' }

/** Waits in the page until its pictures are in and nothing has changed for a moment. A page that never rests gets eight seconds. */
const SETTLED = `new Promise(done => {
  const end = Date.now() + 8000; let last = Date.now();
  const seen = new MutationObserver(() => { last = Date.now() });
  seen.observe(document, { subtree: true, childList: true, characterData: true });
  const look = () => {
    const waiting = [...document.images].some(image => !image.complete && image.loading !== 'lazy');
    const still = Date.now() - last > 700 && !waiting;
    if (still || Date.now() > end) { seen.disconnect(); return done(still) }
    setTimeout(look, 100)
  };
  document.fonts.ready.then(look)
})`

/** Runs in every frame before the page's own code. A kind of message that is not known is stopped. Keeps the page's mistakes too. */
const LISTEN_ONLY = `(() => {
  const stopped = window.__daysideStopped = [], send = WebSocket.prototype.send;
  const errors = window.__daysideErrors = [];
  addEventListener('error', event => { if (event.message && errors.length < 20) errors.push(event.message) });
  const needed = data => {
    try { const { type, action } = JSON.parse(data); return type === 'ping' || type === 'bus_command' && ['subscribe', 'unsubscribe'].includes(action) } catch { return false }
  };
  WebSocket.prototype.send = function (data) {
    if (needed(data)) return send.call(this, data);
    let kind = 'other';
    try { const said = JSON.parse(data); kind = String(said.topic || said.type || 'other').slice(0, 60) } catch {}
    if (!stopped.includes('LIVE ' + kind) && stopped.length < 50) stopped.push('LIVE ' + kind)
  }
})()`

/** `contents()` is the page on screen. `load(url)` shows another one, and `ready()` waits until it works. */
export function hands({ config, contents, load, ready, hush, log = () => {}, clock = Date.now, pause = sleep }) {
  let rehearsal = null, theirs = -Infinity, mine = 0, driven = null

  const page = () => {
    const now = contents()
    if (!now || now.isDestroyed()) throw new Error('no page is open')
    return now
  }

  /** The browser's own control channel, which gives a real touch and can answer a request. */
  async function drive() {
    const now = page()
    if (driven === now && now.debugger.isAttached()) return now.debugger
    now.debugger.attach('1.3')
    driven = now
    now.debugger.on('message', (_event, method, params) => { if (method === 'Fetch.requestPaused') answer(now, params) })
    return now.debugger
  }
  function letGo() {
    if (driven && !driven.isDestroyed() && driven.debugger.isAttached()) driven.debugger.detach()
    driven = null
  }

  const made = url => {
    const { pathname, search } = new URL(url), answers = rehearsal?.answers ?? {}
    return [pathname + search, pathname].find(path => Object.hasOwn(answers, path))
  }
  function answer(now, { requestId, request }) {
    const key = made(request.url)
    const sent = key === undefined ? now.debugger.sendCommand('Fetch.continueRequest', { requestId })
      : now.debugger.sendCommand('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Cache-Control', value: 'no-store' }],
        body: Buffer.from(JSON.stringify(rehearsal.answers[key])).toString('base64') })
    if (key !== undefined) rehearsal.answered.add(key)
    // The page may have gone on without it.
    sent.catch(() => {})
  }

  const used = () => { if (rehearsal) rehearsal.until = clock() + REHEARSAL_MS }

  async function home() {
    const was = rehearsal !== null
    if (was) {
      rehearsal.until = Infinity
      // The page that was looked at goes first: what it saves on its way out is stopped too.
      await load(config.start, async () => { letGo(); rehearsal = null; hush(false) })
      log('rehearsal ended')
    }
    return { rehearsal: false, was }
  }

  async function act(work) {
    mine++
    try { return await work() } finally { await pause(150); mine--; used() }
  }

  return {
    /** Whether input on the screen now is the operator's, not a person's. */
    get busy() { return mine > 0 },
    get rehearsing() { return rehearsal !== null },
    /**
     * Whether a request is to be stopped. One sent while a page closes no longer says which page it was, so all are,
     * but for the terminal's own.
     */
    stops({ method, url }) {
      if (!rehearsal?.on || /^(GET|HEAD|OPTIONS)$/.test(method) || made(url) !== undefined) return false
      if (new URL(url).pathname.startsWith('/api/v1/device/station/')) return false
      rehearsal.stopped.add(method + ' ' + new URL(url).pathname)
      return true
    },
    /** Somebody used the screen. Whoever that is gets the real page. */
    person() { if (rehearsal && !mine) { log('somebody is at the screen'); theirs = clock(); return home() } },
    tick() { if (rehearsal && !mine && clock() >= rehearsal.until) return home() },
    commands: {
      async eval({ js }) {
        used()
        const value = await page().executeJavaScript(js, true)
        return { value: value === undefined ? null : JSON.parse(JSON.stringify(value)) }
      },
      touch: ({ at, to, ms = to ? 300 : 60 }) => act(async () => {
        const now = page(), control = await drive()
        const { w, h } = await now.executeJavaScript('({ w: innerWidth, h: innerHeight })')
        const spot = (from, until, part) => [{ x: (from.x + (until.x - from.x) * part) * w, y: (from.y + (until.y - from.y) * part) * h }]
        const send = (type, touchPoints) => control.sendCommand('Input.dispatchTouchEvent', { type, touchPoints })
        await send('touchStart', spot(at, at, 0))
        const steps = to ? Math.max(2, Math.round(ms / 16)) : 1
        for (let step = 1; step <= steps; step++) {
          await pause(ms / steps)
          if (to) await send('touchMove', spot(at, to, step / steps))
        }
        await send('touchEnd', [])
        if (!rehearsal) letGo()
        return { touched: at }
      }),
      key: ({ key, text }) => act(async () => {
        const now = page()
        if (text) { await now.insertText(text); return { pressed: 'text' } }
        const code = KEYS[key.toLowerCase()] ?? (/^[!-~]$/.test(key) ? key : null)
        if (!code) throw new Error(`This screen has no "${key}" key`)
        now.sendInputEvent({ type: 'keyDown', keyCode: code })
        if (code.length === 1) now.sendInputEvent({ type: 'char', keyCode: code })
        now.sendInputEvent({ type: 'keyUp', keyCode: code })
        return { pressed: key }
      }),
      open: ({ path, rehearse = false, answers = null, js = null }) => act(async () => {
        const url = new URL(path, config.origin)
        // The start page says which display this is.
        for (const [name, value] of new URL(config.start).searchParams) if (!url.searchParams.has(name)) url.searchParams.set(name, value)
        if (!config.allowed(url.href)) throw new Error('This screen only shows ' + new URL(config.start).pathname + ' and below')
        if (answers && !rehearse) throw new Error('Made-up answers need a rehearsal')
        if (rehearse && clock() - theirs < THEIRS_MS) throw new Error('Somebody is using this screen')
        if (rehearsal && !rehearse) await home()
        if (!rehearsal) letGo()
        if (rehearse) {
          rehearsal = { on: rehearsal?.on ?? false, until: clock() + REHEARSAL_MS, answers: answers ?? {}, answered: new Set(), stopped: new Set() }
          hush(true)
          log('rehearsal of', path)
        }
        try {
          await load(url.href, async () => {
            // The page that was there has gone, with whatever it still had to save.
            if (rehearsal) rehearsal.on = true
            if (!rehearse) return
            const control = await drive()
            await control.sendCommand('Page.enable')
            await control.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: LISTEN_ONLY })
            if (answers) await control.sendCommand('Fetch.enable', { patterns: [{ urlPattern: '*/api/*' }] })
          })
          await ready()
          if (js) await page().executeJavaScript(js, true)
          const settled = await page().executeJavaScript(SETTLED)
          const live = rehearse ? await page().executeJavaScript('window.__daysideStopped || null') : []
          if (!live) throw new Error('The live messages of this page could not be stopped')
          return { opened: url.pathname + url.search, settled, ...(rehearse && { rehearsal: true, liveStopped: true, stopped: [...rehearsal?.stopped ?? [], ...live], answered: [...rehearsal?.answered ?? []] }) }
        } catch (error) {
          // Never a page that is not as it was asked for.
          if (rehearsal) await home()
          else await load(config.start).catch(() => {})
          throw error
        }
      }),
      home,
    },
  }
}
