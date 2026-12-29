import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statfsSync } from 'node:fs'
import os from 'node:os'
import { basename, join } from 'node:path'

const percent = value => Math.max(0, Math.min(100, Math.round(value * 100)))
const attempt = read => { try { return read() } catch { return undefined } }

/** How a unit is doing. A one-shot is stopped between its runs, which is as it should be. */
export function unitHealth(text) {
  return text.split(/\n{2,}/).filter(part => part.trim()).map(part => {
    const { Id, Type, ActiveState, Result, NRestarts } = Object.fromEntries(part.split('\n').filter(line => line.includes('='))
      .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    const id = Id.replace(/\.service$/, '')
    if (ActiveState === 'failed' || (Result && Result !== 'success')) return { id, state: 'failed', detail: Result || 'failed' }
    if (ActiveState === 'inactive' && Type !== 'oneshot') return { id, state: 'warn', detail: 'stopped' }
    return { id, state: 'ok', ...(Number(NRestarts) ? { detail: 'started again ' + NRestarts + ' times' } : {}) }
  })
}

/** What the package's other parts found, each in its own file: `{ checked_at, health: { id, state, detail } }`. */
export function findings(folder, now = Date.now()) {
  const files = (attempt(() => readdirSync(folder)) ?? []).filter(name => name.endsWith('.json')).sort()
  return files.map(name => {
    const file = join(folder, name)
    const id = basename(file, '.json')
    const found = attempt(() => JSON.parse(readFileSync(file, 'utf8')))
    if (!found?.health) return { id, state: 'warn', detail: 'no answer from its check' }
    if (!(now - Date.parse(found.checked_at) < 600_000)) return { ...found.health, state: 'warn', detail: 'last checked ' + found.checked_at }
    return found.health
  })
}

function temperature(root = '/sys/class/hwmon') {
  for (const dir of attempt(() => readdirSync(root)) ?? []) {
    const name = attempt(() => readFileSync(join(root, dir, 'name'), 'utf8').trim())
    if (['k10temp', 'coretemp'].includes(name)) return attempt(() => Number(readFileSync(join(root, dir, 'temp1_input'), 'utf8')) / 1000)
  }
}

/** This computer and the package it runs, as the device account sees them. `release` is the installed package's folder. */
export function machine({ release, health: found = '/run/dayside-health', ports = '/sys/class/drm', run }) {
  run ??= (command, args, options = {}) => new Promise((done, fail) =>
    execFile(command, args, { timeout: 15_000, maxBuffer: 8e6, ...options }, (error, stdout, stderr) => error ? fail(Object.assign(error, { stderr })) : done(stdout)))
  // Read once: the link moves when a newer package is installed, and this program is still the older one.
  const { target, units, userUnits } = JSON.parse(readFileSync(join(release, 'selection.json'), 'utf8'))
  const build = { form: 'linux', target: target.id, id: basename(realpathSync(release)) }
  const display = join(release, 'display/display.sh')
  const show = (scope, names) => names.length
    ? run('systemctl', [...scope, 'show', '-p', 'Id,Type,ActiveState,Result,NRestarts', ...names]).then(unitHealth) : []

  return {
    build,
    bootedAt: new Date(Date.now() - os.uptime() * 1000).toISOString(),
    vitals() {
      const disk = attempt(() => statfsSync('/'))
      return { cpuPercent: percent(os.loadavg()[0] / os.cpus().length), memoryPercent: percent(1 - os.freemem() / os.totalmem()),
        diskPercent: disk && percent(1 - disk.bavail / disk.blocks), temperatureC: temperature() }
    },
    /** The television this machine feeds, and whether it is connected. Left out when that cannot be read. */
    displays({ TV_DISPLAY: id, TV_OUTPUT: output }) {
      if (!id || !output) return undefined
      const port = (attempt(() => readdirSync(ports)) ?? []).find(name => /^card\d+-/.test(name) && name.replace(/^card\d+-/, '') === output)
      const status = port && attempt(() => readFileSync(join(ports, port, 'status'), 'utf8').trim())
      return [{ id, ...(['connected', 'disconnected'].includes(status) && { connected: status === 'connected' }) }]
    },
    async health() {
      const parts = await Promise.all([show([], units), show(['--user'], userUnits)])
        .catch(() => [[{ id: 'services', state: 'warn', detail: 'could not be read' }]])
      return [...parts.flat(), ...findings(found)]
    },
    /** By exact names: a pattern makes journalctl read the whole journal first. */
    logs: async lines => (await run('journalctl', [...units.flatMap(name => ['-u', name]), ...userUnits.flatMap(name => ['--user-unit', name]), '-n', String(lines), '--no-pager', '-o', 'short-iso'])).trimEnd().split('\n'),
    /** The real screen, whatever is in front, by the display part of this package. `output` when it is not the first window's. */
    async screenshot(output) {
      if (!existsSync(display)) throw new Error('this package has no display part')
      const dir = mkdtempSync(join(os.tmpdir(), 'dayside-shot-'))
      try {
        const file = join(dir, 'screen.jpg')
        await run('bash', ['-c', '. "$1"; display_capture "$2"', '_', display, file], output ? { env: { ...process.env, KIOSK_OUTPUT: output } } : {})
          .catch(error => { throw new Error(error.stderr?.trim().split('\n').at(-1) || error.message) })
        return { type: 'image/jpeg', data: readFileSync(file).toString('base64') }
      } finally { rmSync(dir, { recursive: true, force: true }) }
    },
  }
}
