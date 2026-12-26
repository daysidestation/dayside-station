// The shell parts, run for real against pretend system commands.
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { judge, PROBE } from '../../../__platforms/linux/terminal/sound.mjs'

function box(commands) {
  const root = mkdtempSync(join(tmpdir(), 'box-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'bin'))
  for (const [name, body] of Object.entries(commands)) {
    writeFileSync(join(root, 'bin', name), '#!/bin/bash\n' + body + '\n')
    chmodSync(join(root, 'bin', name), 0o755)
  }
  writeFileSync(join(root, 'calls'), '')
  return { root, env: { PATH: join(root, 'bin') + ':' + process.env.PATH, HOME: root, ROOT: root },
    calls: () => readFileSync(join(root, 'calls'), 'utf8').split('\n').filter(Boolean) }
}

it('repairs stalled sound one step at a time, then says so once', () => {
  const { root, env, calls } = box({ curl: 'cat "$ROOT/answer"', systemctl: 'echo "$@" >> "$ROOT/calls"' })
  const check = state => {
    writeFileSync(join(root, 'answer'), state && JSON.stringify({ state }))
    return spawnSync('bash', ['__capabilities/audio-guard/linux/playback-check/check.sh'],
      { encoding: 'utf8', env: { ...env, RUNTIME_DIRECTORY: root, DEVICE_USER: 'den' } })
  }
  const kiosk = 'restart dayside-kiosk.service'
  check('stalled'); check('ok'); check('stalled'); check('skipped')
  expect(calls()).toEqual([])
  check('stalled')
  expect(calls()).toEqual([kiosk])
  check('stalled'); check('stalled')
  expect(calls()).toEqual([kiosk, '--user -M den@.host restart wireplumber pipewire-pulse pipewire', kiosk])
  check('stalled')
  expect(check('stalled').stdout).toContain('after both repairs')
  expect(check('stalled').stdout).toBe('')
  expect(calls()).toHaveLength(3)
  expect(judge(0.3)).toEqual({ state: 'ok' })
  expect(judge(0)).toEqual({ state: 'stalled' })
})

it('listens to the real output, and waits for one that was asleep', async () => {
  class Audio {
    constructor() { this.volume = 1; this.reads = 0 }
    get currentTime() { return ++this.reads > Audio.asleep ? 0.3 : 0 }
    play() { Audio.played = this.volume; return Promise.resolve() }
    pause() {}
  }
  const probe = asleep => {
    Audio.asleep = asleep
    return new Function('Audio', 'URL', 'setTimeout', 'return ' + PROBE)(
      Audio, { createObjectURL: () => 'blob:', revokeObjectURL() {} }, done => done())
  }
  expect(judge(await probe(10))).toEqual({ state: 'ok' })
  expect(Audio.played).toBe(1)
  expect(judge(await probe(Infinity))).toEqual({ state: 'stalled' })
})

it.each([
  ['Sway is gone and the login screen shows', 'greeter', false, 1],
  ['Sway hangs', 'user', true, 1],
  ['somebody uses another desktop', 'user', false, 0],
])('when %s, the guard restarts the login screen %#', async (_, session, process, restarts) => {
  const { root, env, calls } = box({
    timeout: 'shift; exec "$@"', swaymsg: 'exit 1', pgrep: `[ "$2" = "$(basename "$ROOT")" ] && exit ${process ? 0 : 1}; exit 1`,
    loginctl: `case "$*" in *Class*) echo ${session};; *) echo 2;; esac`,
    systemctl: 'echo "$@" >> "$ROOT/calls"',
    // The second long pause is the one after a restart.
    sleep: 'echo x >> "$ROOT/sleeps"; [ "$(wc -l < "$ROOT/sleeps")" -lt 9 ] || kill $PPID; /bin/sleep 0.01',
  })
  writeFileSync(join(root, 'sway-ipc.1.sock'), '')
  spawnSync('bash', ['__capabilities/screen-host/linux/display-sway/display-guard.sh'],
    { env: { ...env, XDG_RUNTIME_DIR: root }, timeout: 8000 })
  expect(calls()).toEqual(Array(restarts).fill('restart display-manager.service'))
})

it('mirrors only while both screens are on, gives the page the keys, and starts afresh with a new Sway', async () => {
  const { root, env, calls } = box({
    timeout: 'shift; exec "$@"',
    swaymsg: `[ -e "$SWAYSOCK.live" ] || exit 1
case "$*" in *get_outputs*) cat "$ROOT/outputs";; *get_version*) ;; *) echo "$@" >> "$ROOT/calls";; esac`,
    'wl-mirror': 'echo "mirror $*" >> "$ROOT/calls"; trap "echo gone >> $ROOT/calls; exit" TERM; while :; do /bin/sleep 0.05; done',
    sleep: '/bin/sleep 0.3',
  })
  const socket = join(root, 'sway-ipc.1.sock')
  for (const file of [socket, socket + '.live', join(root, 'wayland-1')]) writeFileSync(file, '')
  const outputs = tv => writeFileSync(join(root, 'outputs'), JSON.stringify([{ name: 'DESK', active: true }, { name: 'TV', active: tv }]))
  outputs(false)
  const run = spawn('bash', ['mirror/mirror.sh'], { cwd: layout(root), stdio: 'ignore',
    env: { ...env, XDG_RUNTIME_DIR: root, KIOSK_OUTPUT: 'DESK', MIRROR_TO: 'TV' } })
  onTestFinished(() => { run.kill('SIGKILL') })
  const ended = new Promise(done => run.on('exit', done))
  await new Promise(done => setTimeout(done, 400))
  expect(calls()).toEqual([])
  outputs(true)
  await expect.poll(calls, { timeout: 4000 }).toEqual(['mirror --fullscreen-output TV --fullscreen DESK',
    '[app_id="at.yrlf.wl_mirror"] move to output TV, fullscreen enable', '[app_id="dayside-terminal"] focus'])
  outputs(false)
  await expect.poll(() => calls().at(-1), { timeout: 4000 }).toBe('gone')
  outputs(true)
  await expect.poll(() => calls().length, { timeout: 4000 }).toBe(7)
  rmSync(socket + '.live')
  expect(await ended).toBe(1)
})

/** The two parts side by side, as they are in a package. */
function layout(root) {
  const release = join(root, 'release')
  for (const [to, from] of [['mirror/mirror.sh', 'mirror/mirror.sh'], ['display/display.sh', 'display-sway/display.sh']]) {
    mkdirSync(join(release, to, '..'), { recursive: true })
    writeFileSync(join(release, to), readFileSync('__capabilities/screen-host/linux/' + from))
  }
  return release
}
