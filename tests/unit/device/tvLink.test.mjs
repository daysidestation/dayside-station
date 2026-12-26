// The television link check, run for real against a pretend port, desktop and Home Assistant.
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'

function den() {
  const root = mkdtempSync(join(tmpdir(), 'tv-')), port = join(root, 'sys/class/drm/card1-TV')
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  for (const dir of ['bin', 'state', 'health', 'dev', 'ha', 'sys/class/drm/card1-TV/drm_dp_aux1']) mkdirSync(join(root, dir), { recursive: true })
  const commands = {
    // The last argument that is an address says what is asked.
    curl: `for a; do case "$a" in http*) url=$a;; esac; done
[ -e "$ROOT/ha/down" ] && exit 7
case "$url" in
  */api/states/*) cat "$ROOT/ha/\${url##*/}" ;;
  *) while [ $# -gt 0 ]; do [ "$1" = -d ] && body=$2; shift; done
     echo "\${url##*/services/} $(jq -r '.entity_id // .notification_id' <<< "$body")" >> "$ROOT/calls"
     [ ! -e "$ROOT/cure" ] || . "$ROOT/cure" ;;
esac`,
    sleep: ':', timeout: 'shift; exec "$@"', runuser: 'echo "output \${!#}" >> "$ROOT/calls"',
  }
  for (const [name, body] of Object.entries(commands)) {
    writeFileSync(join(root, 'bin', name), '#!/bin/bash\n' + body + '\n')
    chmodSync(join(root, 'bin', name), 0o755)
  }
  const put = (name, value) => writeFileSync(join(root, name), value)
  const at = {
    link: value => { put('sys/class/drm/card1-TV/status', value); at.linked = value },
    watts: value => put('ha/sensor.tv', JSON.stringify({ state: String(value) })),
    wanted: value => put('ha/input_boolean.tv', JSON.stringify({ state: value })),
    adapter: works => put('dev/drm_dp_aux1', works ? 'x'.repeat(16) : ''),
    down: yes => (yes ? put('ha/down', '') : rmSync(join(root, 'ha/down'), { force: true })),
    cure: script => put('cure', script), forget: () => rmSync(join(root, 'state/acted'), { force: true }),
    run(times = 1) {
      put('calls', '')
      for (let i = 0; i < times; i++) {
        const { status, stderr } = spawnSync('bash', ['__capabilities/screen-host/linux/tv-link/check.sh'], { encoding: 'utf8', env: {
          PATH: join(root, 'bin') + ':' + process.env.PATH, ROOT: root, SYS: join(root, 'sys'), DEV: join(root, 'dev'), DEVICE_USER: 'root',
          RUNTIME_DIRECTORY: join(root, 'state') + ':' + join(root, 'health'), TV_OUTPUT: 'TV', HOME_URL: 'http://home.test', HOME_KEY: '/none',
          TV_WANTED: 'input_boolean.tv', TV_POWER_SENSOR: 'sensor.tv', TV_ON_SCRIPT: 'script.on', TV_OFF_SCRIPT: 'script.off', TV_PLUG: 'switch.tv' } })
        expect([status, stderr]).toEqual([0, ''])
        // A probe writes "detect" to the port, which a real one does not keep.
        put('sys/class/drm/card1-TV/status', readFileSync(join(port, 'status'), 'utf8').replace(/^detect\n$/, at.linked))
      }
      const { health } = JSON.parse(readFileSync(join(root, 'health/tv-link.json'), 'utf8'))
      return { state: health.state, detail: health.detail, calls: readFileSync(join(root, 'calls'), 'utf8').split('\n').filter(Boolean) }
    },
    latched: () => existsSync(join(root, 'state/alert')),
  }
  put('sys/class/drm/card1-TV/enabled', 'enabled\n')
  at.link('connected\n'); at.watts(130); at.wanted('on'); at.adapter(true)
  return at
}
const notice = 'persistent_notification/create dayside_tv_link', cleared = 'persistent_notification/dismiss dayside_tv_link'

it('leaves a working television alone', () => {
  expect(den().run(3)).toEqual({ state: 'ok', detail: 'connected', calls: [] })
})

it('tells somebody once about an adapter that hangs, and never touches the television for it', () => {
  const tv = den()
  tv.adapter(false)
  expect(tv.run()).toMatchObject({ state: 'failed', calls: [] })
  expect(tv.run(3)).toMatchObject({ state: 'failed', detail: expect.stringContaining('unplug it'), calls: [notice] })
  tv.adapter(true)
  expect(tv.run()).toEqual({ state: 'ok', detail: 'connected', calls: [cleared] })
})

it('repairs a dead link one step a minute, then tells somebody and stops', () => {
  const tv = den()
  tv.link('disconnected\n')
  expect(tv.run()).toEqual({ state: 'warn', detail: 'no picture; repair 1 of 4', calls: [] })
  expect(tv.run().calls).toEqual(['output disable', 'output enable'])
  expect(tv.run().calls).toEqual(['script/turn_on script.off', 'script/turn_on script.on'])
  expect(tv.run().calls).toEqual(['switch/turn_off switch.tv', 'switch/turn_on switch.tv', 'script/turn_on script.on'])
  expect(tv.run()).toMatchObject({ state: 'failed', calls: [notice] })
  expect(tv.run(3).calls).toEqual([])
  // Off and on again does not start the power cycles again on a link that is still dead.
  tv.forget(); tv.wanted('off')
  expect(tv.run()).toMatchObject({ state: 'ok', calls: [] })
  tv.wanted('on')
  expect(tv.run(2).calls).toEqual([])
  tv.link('connected\n')
  expect(tv.run()).toEqual({ state: 'ok', detail: 'connected', calls: [cleared] })
})

it('stops as soon as a repair works', () => {
  const tv = den()
  tv.watts(1)
  tv.cure('[ "$url" != http://home.test/api/services/script/turn_on ] || echo "{\\"state\\":\\"130\\"}" > "$ROOT/ha/sensor.tv"')
  expect(tv.run(3)).toMatchObject({ state: 'ok', calls: ['output disable', 'output enable', 'script/turn_on script.off', 'script/turn_on script.on'] })
  expect(tv.run(2).calls).toEqual([])
})

it('does not power cycle a television for ever that will not turn on', () => {
  const tv = den()
  tv.watts(1)
  tv.run(5)
  expect(tv.latched()).toBe(true)
  expect(tv.run(6)).toEqual({ state: 'failed', detail: 'no picture after every repair', calls: [] })
  tv.watts(130)
  expect(tv.run().calls).toEqual([cleared])
})

it('leaves a television alone that is off, or that it knows nothing about', () => {
  const tv = den()
  tv.link('disconnected\n'); tv.watts(1); tv.wanted('off')
  expect(tv.run(3)).toEqual({ state: 'ok', detail: 'the television is off', calls: [] })
  tv.wanted('on'); tv.down(true)
  expect(tv.run(3)).toMatchObject({ state: 'warn', calls: [] })
})

it('goes on after its own power cycle made the television look switched off', () => {
  const tv = den()
  tv.link('disconnected\n')
  tv.run(3)
  tv.wanted('off')
  expect(tv.run().calls[0]).toBe('switch/turn_off switch.tv')
})
