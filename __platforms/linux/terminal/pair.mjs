import { execFile } from 'node:child_process'

/** The second screen's settings, or null for a terminal with one window. */
export const sidecar = env => env.KIOSK_OUTPUT && env.KIOSK_SECOND_URL && env.KIOSK_SECOND_OUTPUT && env.DAYSIDE_RELEASE
  ? { url: env.KIOSK_SECOND_URL, output: env.KIOSK_SECOND_OUTPUT, ready: env.KIOSK_SECOND_READY || env.KIOSK_READY || undefined } : null

/**
 * What to do now, in order. `lead`: 'tv', 'monitor' or null when the station has not said.
 * `mark`: the monitor page's own, 'dark', 'mirror' or null.
 */
export function pair({ lead, mark, now: { lead: was, asleep, mirroring } }) {
  const beside = lead === 'tv' ? mark : null
  return [
    ...(asleep && beside !== 'dark' ? ['wake'] : []),
    ...(mirroring && beside !== 'mirror' ? ['unmirror'] : []),
    ...(lead && lead !== was ? ['lead:' + lead] : []),
    ...(!asleep && beside === 'dark' ? ['sleep'] : []),
    ...(!mirroring && beside === 'mirror' ? ['mirror'] : []),
  ]
}

/** Calls the package's display part: `place` a window, `focus` one, or turn an output's `power` on or off. */
export const display = script => (name, ...args) => new Promise((done, fail) =>
  execFile('bash', ['-c', '. "$1" && display_env && shift && "$@"', '_', script, 'display_' + name, ...args], { timeout: 10_000 },
    error => error ? fail(error) : done()))

/**
 * Two screens, one in charge: it has the sound and the keys. `first` is on the television, `second` on the monitor.
 *
 * Until the station has answered, the monitor is in charge, so somebody at the desk has a screen that works. While the
 * station is away, whoever was in charge stays so and the monitor is awake. `tv` is the television's id at the station.
 */
export function together({ first, second, tv, power, focus, mirror, log = () => {} }) {
  const windows = { tv: first, monitor: second }
  // Taken to be asleep: whatever ran before may have left it so.
  const now = { lead: null, asleep: true, mirroring: false }
  const failing = new Set()
  let lead = 'monitor', known = false, busy = false, again = false, run = 0
  first.mute(true)

  // Again after a window is placed, which can move the focus.
  const refocus = () => focus(windows[now.lead ?? lead].name).catch(() => {})
  const asleep = value => { now.asleep = value; second.rest(value) }
  const covered = value => { now.mirroring = value; second.cover(value) }
  const effects = {
    async wake() { await power('on'); asleep(false) },
    async sleep() { await power('off'); asleep(true) },
    async 'lead:tv'() { now.lead = 'tv'; first.mute(false); second.mute(true); await refocus() },
    async 'lead:monitor'() { now.lead = 'monitor'; second.mute(false); first.mute(true); await refocus() },
    async mirror() {
      const mine = ++run
      covered(true)
      mirror.start(() => { if (mine === run) covered(false) })
    },
    async unmirror() { run++; await mirror.stop(); covered(false) },
  }

  async function step() {
    again = true
    if (busy) return
    busy = true
    while (again) {
      again = false
      for (const name of pair({ lead, mark: known ? second.mark : null, now })) {
        try {
          await effects[name]()
          failing.delete(name)
        } catch (error) {
          // Tried again at the next look, and said once.
          if (!failing.has(name)) log('could not', name + ':', error.message)
          failing.add(name)
        }
      }
    }
    busy = false
  }

  return {
    step, refocus,
    /** The station's last answer, or null when it did not give one. */
    heard(answer) {
      known = answer !== null && !answer.displays.some(({ id, state }) => id === tv && state === 'unknown')
      if (typeof answer?.lead === 'boolean') lead = answer.lead ? 'tv' : 'monitor'
      return step()
    },
  }
}
