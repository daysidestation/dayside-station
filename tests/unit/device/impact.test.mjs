import { expect, it } from 'vitest'
import { affected, matches } from '../../../tools/device/impact.mjs'
import AdmZip from 'adm-zip'
import { runTool } from '../../../tools/device/publicOutput.mjs'
import { registry } from '../../../tools/device/registry.mjs'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, matchesGlob } from 'node:path'
import { parse } from 'yaml'
import { resolve } from '../../../tools/device/resolve.mjs'
import { discover } from '../../../tools/device/discover.mjs'
import { readDevice } from '../../../tools/device/inventoryReader.mjs'
import { profile } from '../../_fixtures/device/profiles/tree.mjs'

const manifest = (id, platform, entry) => ({
  target: { id, platform }, modules: [{ entry }],
})
const old = manifest('desk', 'android', '__capabilities/old/android/module/build.gradle')
const desk = manifest('desk', 'android', '__capabilities/new/android/module/build.gradle')
const phone = manifest('phone', 'android', '__capabilities/input/android/module/build.gradle')
const web = manifest('web', 'chromium', '__app_modules/home/share/chromium/share/index.js')
const before = [old, phone, web]
const after = [desk, phone, web, manifest('future', 'ios'), manifest('watch', 'garmin')]

it.each([
  ['tools/device/resolve.mjs', ['desk', 'phone', 'web']],
  ['unknown', ['desk', 'phone', 'web']],
  ['__platforms/android/settings.gradle', ['desk', 'phone']],
  ['__capabilities/old/device-profiles/android/deleted.yml', ['desk']],
  ['__capabilities/new/android/module/service.kt', ['desk']],
  ['__app_modules/home/share/browser/helper.js', ['web']],
])('selects dependent builds for %s', (path, expected) => {
  expect(affected([path], before, after)).toEqual(expected)
})
it('does not let known edits mask uncertainty', () => {
  expect(affected(['__capabilities/new/main', 'other'], before, after)).toEqual(['desk', 'phone', 'web'])
})

const cli = 'tests/_fixtures/device/selections/ci.mjs'
function run(args, input) {
  return JSON.parse(execFileSync(process.execPath, [cli, ...args], { input, encoding: 'utf8' }))
}
it('runs the public matrix with both graphs and falls back when the base is unavailable', ctx => {
  const root = mkdtempSync(join(tmpdir(), 'before-'))
  ctx.onTestFinished(() => rmSync(root, { recursive:true, force:true }))
  const file = join(root, 'graph.json')
  const matrix = input => run(['matrix', file], input).include
  const full = matrix('__platforms/android/build.gradle\0')
  expect(full.filter(row => row.platform === 'esp32')).toHaveLength(25)
  expect(full.filter(row => row.platform === 'chromium').map(row => row.id).sort())
    .toEqual(['share', 'youtube'])
  expect(full.filter(row => row.platform === 'android')).toEqual([
    { id: 'capture combined display notifications', platform: 'android' },
  ])
  // One job, one Mac, every Mac target.
  expect(full.filter(row => row.platform === 'macos')).toEqual([{ id: 'food journal links personal', platform: 'macos' }])
  const graph = run(['graph'])
  writeFileSync(file, JSON.stringify(graph))
  const adminView = 'frontend/src/modules/Admin/Access/AccessLayout.jsx'
  expect(graph.some(selection => matches(adminView, selection))).toBe(false)
  expect(matrix(adminView + '\0__platforms/android/settings.gradle\0').filter(row => row.platform === 'android'))
    .toEqual(full.filter(row => row.platform === 'android'))
  expect(matrix('__capabilities/notifications/android/changed.kt\0').map(row => row.id))
    .toEqual(['capture combined notifications'])
  expect(matrix('__platforms/chromium/shell/package.mjs\0')).toHaveLength(2)
  expect(matrix('tools/device/discover.mjs\0')).toEqual(full)
  // A file outside every selection builds everything except the Macs, which GitHub
  // often cannot supply; a Mac selection's own file still asks for one.
  expect(matrix('__backend/index.mjs\0')).toEqual(full.filter(row => row.platform !== 'macos'))
  expect(matrix('__platforms/macos/Package.swift\0').filter(row => row.platform === 'macos')).toHaveLength(1)
  expect(matrix('__platforms/macos/README.md\0').filter(row => row.platform === 'macos')).toEqual([])
  expect(matrix('__capabilities/screen-host/macos/Links/changed.swift\0').filter(row => row.platform === 'macos')).toHaveLength(1)
  // The rescue-key push (97a51a8466..ab12ad5a2d) also changed the Android
  // phone. Keep the paths here so a shallow checkout exercises the same push.
  const rescue = [
    '__capabilities/media-service/android/media-service/shell/src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java',
    '__capabilities/screen-host/browser/input.mjs',
    '__capabilities/screen-host/browser/input/rescueKey.js',
    '__capabilities/screen-host/browser/input/rescueKey.test.js',
    '__capabilities/widgets/android/widgets/shell/src/main/java/dev/daysidestation/dayside/cap/widgets/shell/DeviceState.java',
    '__capabilities/widgets/android/widgets/shell/src/test/java/dev/daysidestation/dayside/cap/widgets/shell/DeviceStateTest.java',
    '__docs/reference/core/device-targets.yml',
    '__platforms/android/shell-kit/src/main/java/dev/daysidestation/dayside/shellkit/DeviceTileModel.java',
    '__platforms/android/shell-kit/src/main/java/dev/daysidestation/dayside/shellkit/ScreenSnapshot.java',
    '__platforms/android/shell-kit/src/main/java/dev/daysidestation/dayside/shellkit/TargetPicker.java',
    '__platforms/android/shell-kit/src/test/java/dev/daysidestation/dayside/shellkit/DeviceTileModelTest.java',
    'frontend/src/composition/screens/ScreenRenderer.jsx',
  ]
  const planned = (...paths) => matrix(paths.join('\0') + '\0')
  const mac = rows => rows.filter(row => row.platform === 'macos')
  expect(planned(...rescue)).toEqual(full.filter(row => row.platform !== 'macos'))
  expect(mac(planned('__capabilities/screen-host/browser/input.mjs'))).toEqual([])
  // A Mac file can share its owner with a non-Mac sample in the real tree.
  expect(mac(planned('__app_modules/wellness/health/macos/FoodCapture/Module.swift'))).toEqual(mac(full))
  expect(mac(planned('__capabilities/screen-host/browser/input.mjs',
    '__capabilities/screen-host/portable/appDefinitions.mjs'))).toEqual(mac(full))
  for (const path of [
    '__capabilities/desktop/device-profiles/macos/shell.yml',
    'tests/native/macos/Checks.swift',
    'tests/unit/device/macosApp.test.mjs',
    'tests/_fixtures/device/macos/Module.swift',
    'tools/device/build.mjs',
  ]) {
    expect(mac(planned(path)), path).toEqual(mac(full))
  }
  expect(run(['build', 'share']).digest).toMatch(/^[a-f0-9]{64}$/)
}, 60000)

it('skips pushes confined to browser source and retains mixed, PR and manual device checks', () => {
  const { push, pull_request, workflow_dispatch } = parse(readFileSync('.github/workflows/device-builds.yml', 'utf8')).on
  // As GitHub reads `paths`: the last pattern that matches a path decides.
  const wanted = path => push.paths.reduce((yes, glob) => (glob === '**' || matchesGlob(path, glob.replace(/^!/, '')) ? !glob.startsWith('!') : yes), false)
  const skipped = paths => !paths.some(wanted)
  const views = ['frontend/src/modules/Admin/Access/AccessList.jsx', 'frontend/src/modules/Admin/Access/AccessLayout.scss']
  expect(skipped(views)).toBe(true)
  expect(skipped(['frontend/src/Apps/AdminApp.jsx'])).toBe(true)
  // The browser extension carries these.
  for (const path of ['frontend/src/dispatch/app.jsx', 'frontend/src/composition/shareDeliveries.js']) expect(skipped([path]), path).toBe(false)
  for (const path of ['frontend/api.contract.yml', 'frontend/package.json', 'package-lock.json', 'tools/device/build.mjs',
    '.github/workflows/device-builds.yml', '__platforms/android/build.gradle', '__capabilities/notifications/android/changed.kt',
    '__capabilities/playback/services/playback-hub/web.py']) {
    expect(skipped([...views, path]), path).toBe(false)
  }
  expect(pull_request).toBeNull()
  expect(workflow_dispatch).toBeNull()
})

it('limits public builds to read access without publishing outputs', () => {
  const workflow = parse(readFileSync('.github/workflows/device-builds.yml', 'utf8'))
  expect(workflow.permissions).toEqual({ contents: 'read' })
  expect(workflow.jobs.build.strategy.matrix).toContain('needs.select.outputs.matrix')
  expect(JSON.stringify(workflow)).not.toMatch(/secrets\.|upload-artifact|pull_request_target/)
})

it('picks up a newly discovered contribution without editing a shell or exposing private fields', ctx => {
  const root = mkdtempSync(join(tmpdir(), 'synthetic-'))
  ctx.onTestFinished(() => rmSync(root, { recursive:true, force:true }))
  const canary = 'DAYSIDE_PROVISIONING_CANARY_12345678'
  const owner = '__capabilities/sample'
  profile(root, 'extra', 'Extra', owner)
  writeFileSync(join(root, 'desk.yml'), JSON.stringify({
    id: 'desk', profiles: ['sample/extra'], token: canary,
  }))
  const fixture = readDevice('desk', { macosDir: root })
  const real = resolve(fixture, discover(root, 'macos'), new Map(), [])
  expect(JSON.stringify(real)).not.toContain(canary)
  expect(affected([owner + '/macos/Extra/Module.swift'], [phone], [phone, real])).toEqual(['desk'])
})

const secret = 'DAYSIDE_PROVISIONING_CANARY_12345678'
function scratch(ctx) {
  const dir = mkdtempSync(join(tmpdir(), 'device-scan-'))
  ctx.onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
function archive(name, data) {
  const zip = new AdmZip()
  zip.addFile(name, data)
  return zip.toBuffer()
}

it.for(['android', 'macos', 'chromium'])('rejects canaries before inspecting %s contents', async (platform, ctx) => {
  const dir = scratch(ctx)
  const path = join(dir, 'artifact')
  const bytes = Buffer.from(secret.repeat(128))
  if (platform === 'macos') {
    writeFileSync(join(dir, 'menu'), bytes)
    execFileSync('tar', ['-cf', path, 'menu'], { cwd: dir, stdio: 'pipe' })
  } else {
    const data = platform === 'android' ? archive('assets/payload-baked.jar', archive('classes.dex', bytes))
      : archive('resources/app/control.js', bytes)
    expect(data.includes(secret)).toBe(false)
    writeFileSync(path, data)
  }
  const adapter = registry.get(platform).adapter
  await expect(Promise.resolve().then(() => adapter.inspectArtifact(path))).rejects.toThrow(/^Unsafe artifact$/)
})

it('names a failed tool without its arguments or output', async () => {
  const error = await runTool(process.execPath, ['-e', 'console.error("private-text"); process.exit(3)']).catch(e => e)
  expect(error.tool).toBe('node')
  expect(JSON.stringify(error) + error.message).not.toContain('private-text')
  expect((await runTool('bash', ['gradlew', 'private-text']).catch(e => e)).tool).toBe('bash gradlew')
})

it.for(['stdout', 'stderr'])('rejects Android async tool %s', async stream => {
  await expect(runTool(process.execPath, ['-e', 'process.' + stream + '.write("' + secret + '")']))
    .rejects.toThrow(/^Unsafe tool output$/)
})

it.for([1, 2, 'artifact'])('rejects ZIP tool leaks in %s without echoing them from CI', (fd, ctx) => {
  const dir = scratch(ctx)
  const inject = fd === 'artifact' ? 'echo ' + secret.repeat(128) + ' >>worker.js' : 'echo ' + secret + ' >&' + fd
  writeFileSync(join(dir, 'zip'), '#!/bin/sh\n' + inject + '\nexec /usr/bin/zip "$@"\n', { mode: 0o700 })
  const result = spawnSync(process.execPath, [cli, 'build', 'share'], {
    encoding: 'utf8', env: { ...process.env, PATH: dir + ':' + process.env.PATH },
  })
  expect(result.status).toBe(1)
  expect(result.stdout + result.stderr).not.toContain(secret)
  expect(result.stderr).toContain('share failed during ' + (fd === 'artifact' ? 'artifact' : 'tool output'))
  // A whole build runs each time, the extension's screens included.
}, 60_000)

it.for([
  { category: 'wrapper download, timeout', reason: 'Downloading from https://private-text/gradle.zip failed: timeout\n at org.gradle.wrapper.Download.downloadInternal(Download.java:1)' },
  { category: 'dependency resolution, rate limited', reason: 'Could not GET https://private-text. Received status code 429 from server' },
  { category: 'dependency resolution, DNS', reason: 'Could not GET https://private-text.\njava.net.UnknownHostException: private-text' },
  { category: 'daemon', reason: 'Gradle build daemon disappeared unexpectedly (private-text)' },
  { category: 'task', reason: "Execution failed for task ':private-text'." },
  { category: 'unknown', reason: 'unrecognised private-text' },
  { category: 'unsafe', reason: secret + ' Could not GET https://private-text' },
])('reports only the Gradle failure category $category', ({ reason, category }, ctx) => {
  const dir = scratch(ctx)
  writeFileSync(join(dir, 'bash'), '#!/bin/sh\nprintf "%s\\n" "$FIXTURE_ERROR" >&2\nexit 17\n', { mode: 0o700 })
  const result = spawnSync(process.execPath, [cli, 'build', 'display'], {
    encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: 'true', FIXTURE_ERROR: reason, PATH: dir + ':' + process.env.PATH },
  })
  expect(result.status).toBe(category.endsWith('rate limited') ? 75 : 1)
  expect(result.stdout).toBe('')
  const failure = category === 'unsafe' ? 'tool output' : 'Android preparation (bash gradlew, exit 17, ' + category + ')'
  expect(result.stderr.trim()).toBe('Public device display failed during ' + failure)
})

it.for([
  ['75 75 0', 0, ['60', '120']],
  ['75 75 75', 1, ['60', '120']],
  ['1 1', 1, ['20']],
])('backs off for rate limits and preserves failures for %s', ([codes, status, delays]) => {
  const workflow = parse(readFileSync('.github/workflows/device-builds.yml', 'utf8'))
  const step = workflow.jobs.build.steps.find(s => s.name === 'Build and inspect public selection')
  const result = spawnSync('bash', ['-e', '-c', `
    set -- ${codes}
    node() {
      if [[ "$3" = display ]]; then echo display; return 0; fi
      local code=\${answers[i++]}
      return "$code"
    }
    answers=("$@")
    i=0
    sleep() { echo "wait $1"; }
    ${step.run}
  `], { encoding: 'utf8', env: { TARGETS: 'capture display', FIXTURES: 'stub' } })
  expect(result.status).toBe(status)
  expect(result.stdout.split('\n').filter(line => /^(wait |display)/.test(line)))
    .toEqual([...delays.map(delay => 'wait ' + delay), 'display'])
})
