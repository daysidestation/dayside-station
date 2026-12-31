/** Where the window may go: the start page's own site, at or below its path. */
export function policy({ url, ready = 'body > *', timeout = 30000, scale = 1 }) {
  const start = new URL(url)
  if (!/^https?:$/.test(start.protocol) || start.username || start.password || start.hash) throw new Error('Invalid start page')
  if (!Number.isInteger(timeout) || timeout < 8000 || !(scale >= 0.5 && scale <= 4)) throw new Error('Invalid kiosk settings')
  const base = start.pathname.replace(/\/$/, '')
  return {
    start: start.href, origin: start.origin, ready, timeout, scale,
    allowed(value) {
      try {
        const at = new URL(value)
        return at.origin === start.origin && !at.username && !at.password
          && (at.pathname === base || at.pathname.startsWith(base + '/'))
      } catch { return false }
    },
  }
}

/** The scale to force on the page, or null to use the desktop's own. */
export const pageScale = env => env.KIOSK_SCALE || (env.XDG_SESSION_TYPE === 'wayland' ? null : '1')

// What a page here may use. Everything else is refused.
const granted = new Set(['media', 'fullscreen', 'screen-wake-lock', 'speaker-selection'])
export const mayUse = (config, permission, origin) => {
  try { return granted.has(permission) && new URL(origin).origin === config.origin } catch { return false }
}

/** Keep the page inside the policy, and take away the browser's own ways out. */
export function lock(contents, config) {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const guard = event => {
    if (event.isMainFrame !== false && !config.allowed(event.url)) event.preventDefault()
  }
  contents.on('will-navigate', guard)
  contents.on('will-redirect', guard)
  contents.on('context-menu', event => event.preventDefault())
  contents.on('before-input-event', (event, input) => {
    if (/^(F[0-9]+|Browser.*)$/.test(input.key) || input.alt || input.meta
      || (input.control && /^[a-z0-9+=_-]$/i.test(input.key) && !/^[acvxz]$/i.test(input.key))) event.preventDefault()
  })
}

/** Whether an input event is somebody's doing. Windows that change places make the pointer enter and leave them. */
export const touch = type => /^(rawKeyDown|keyDown|char|mouseDown|mouseWheel|touchStart|gesture\w+)$/.test(type)

/** Keep the window on screen until the app itself lets go of it. `lost` replaces taking the whole screen and the focus back. */
export function hold(win, released, lost = null) {
  win.on('close', event => { if (!released()) event.preventDefault() })
  const back = () => { if (released()) return; win.restore(); if (lost) return lost(); win.setKiosk(true); win.focus() }
  win.on('minimize', back)
  win.on('leave-full-screen', back)
}

/**
 * Whether the app itself has to come back when something else is in front of it. An X11 desktop can put its panel, its
 * menu or another program there. Sway keeps a full-screen window in front, and two windows are placed by their terminal.
 */
export const keepsFront = (env, place) => !place && env.XDG_SESSION_TYPE !== 'wayland'

/** Calls recover when the page has not been healthy for `timeout`. */
export function watchdog(timeout, recover, now = Date.now()) {
  let deadline = now + timeout
  function failed(time = Date.now()) {
    deadline = time + timeout
    recover()
  }
  return {
    failed,
    healthy(time = Date.now()) { deadline = time + timeout },
    tick(time = Date.now()) { if (time >= deadline) failed(time) },
  }
}
