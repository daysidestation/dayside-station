import { it, expect } from 'vitest'
import { firmwareLibrary, lockedEntry, generatedAndroid } from '../../../tools/device/dependencies.mjs'
import { inventory } from '../../../tools/device/inventory.mjs'
import { readFileSync } from 'node:fs'

it('requires an exact import and the matching direct npm lock in the consumer scope', () => {
  const base = '__app_modules/wellness/fitness/services/fitness-controller'
  const files = new Map(['package.json','package-lock.json'].map(name =>
    [base + '/' + name, readFileSync(base + '/' + name, 'utf8')]))
  const check = spec => lockedEntry(files, base + '/src/ant.mjs', spec)
  expect(check('incyclist-ant-plus/lib/bindings/index.js')).toBe(true)
  for (const spec of ['incyclist-ant-plus/lib/fake.js','incyclist-ant-plus/../sharp','fake','sharp'])
    expect(check(spec)).toBe(false)
  files.set(base + '/src/package.json', '{}')
  expect(check('incyclist-ant-plus')).toBe(false)
  files.delete(base + '/src/package.json')
  const lock = base + '/package-lock.json'
  files.set(lock, files.get(lock).replace('sha512-My4', 'sha512-Bad'))
  expect(check('incyclist-ant-plus')).toBe(false)
})

it('checks every expanded firmware recipe including OTA and rejects false headers', () => {
  const [board] = inventory(['__platforms/esp32/targets/ir-blaster/firmware/platformio.ini'])
  const recipes = Object.values(board.variants)
  expect(recipes).toHaveLength(2)
  expect(firmwareLibrary(recipes, 'IRsend.h')).toBeTruthy()
  expect(firmwareLibrary(recipes, 'IRfake.h')).toBeFalsy()
  expect(firmwareLibrary([recipes[0], {lib_deps:['fake/IRremoteESP8266@2.9.0']}], 'IRsend.h')).toBeFalsy()
  expect(firmwareLibrary([], 'IRsend.h')).toBeFalsy()
})

it('scopes generated imports to the producing project or consumers with a project edge', () => {
  const r = 'dev.daysidestation.dayside.shellkit.R'
  expect(generatedAndroid(':nfc', [':shell-kit'], r)).toBe(true)
  expect(generatedAndroid(':nfc', [], r)).toBe(false)
  expect(generatedAndroid(':nfc', [':shell-kit'], r + 'Fake')).toBe(false)
  expect(generatedAndroid(':other', [], 'dev.daysidestation.dayside.generated.DeviceConfig')).toBe(false)
})

it('runs each public firmware generator in isolation, including the pressure mat build fingerprint', async () => {
  const { publicHeader } = await import('../../_fixtures/device/publicFirmware.mjs')
  const { execFileSync } = await import('node:child_process')
  const paths = execFileSync('git', ['ls-files','*firmware/platformio.ini','*firmware/tools/gen-config.mjs',
    '*firmware/src/main.cpp','*firmware/src/Mat*.h','*esp32/pressure-mat/MatEvents.h','*esp32/pressure-mat/PressureMatDetector.h'], {encoding:'utf8'}).trim().split('\n')
  const files = new Map(paths.map(file => [file, readFileSync(file)]))
  const boards = inventory(paths).filter(t => t.config)
  expect(boards).toHaveLength(10)
  for (const board of boards) expect(publicHeader(files, board), board.destination).toBe(true)
})

it('pins public host recipes and rejects an unrelated package or changed generator', async () => {
  const { hostProvider, firmwareProvider } = await import('../../../tools/device/dependencies.mjs')
  const base = '__app_modules/wellness/fitness/services/fitness-controller/'
  const recipe = '__app_modules/wellness/fitness/linux/sensor-bridge/build-scorer.sh'
  const files = new Map([[recipe, readFileSync(recipe)]])
  expect(hostProvider(files, base + 'src/bz3score.c', 'bozorth.h')).toBeTruthy()
  expect(hostProvider(files, base + 'src/bz3score.c', 'bogus.h')).toBeFalsy()
  files.set(recipe, 'exit 0')
  expect(hostProvider(files, base + 'src/bz3score.c', 'bozorth.h')).toBeFalsy()
  const [board] = inventory(['__platforms/esp32/targets/obd-relay/firmware/platformio.ini'])
  const file = board.fixed.moves['firmware/src/VehicleTelemetry.h']
  expect(firmwareProvider(board, file, 'FreematicsPlus.h').variants)
    .toEqual(['freematics-oneplus-b','freematics-oneplus-b-ble'])
  expect(firmwareProvider(board, file, 'unity.h')).toBeFalsy()
})

it('never substitutes ESP32 compiler headers for an absent S3 compiler', async () => {
  const { arduinoHeaders } = await import('../../../tools/device/nativeEvidence.mjs')
  const { mkdirSync, mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const root = mkdtempSync(join(tmpdir(), 'pio-chip-'))
  try {
    const packages = join(root, 'packages')
    const framework = join(packages, 'framework-arduinoespressif32')
    const platform = join(root, 'platforms/espressif32')
    const toolchain = join(packages, 'toolchain-xtensa-esp32')
    const gcc = join(toolchain, 'lib/gcc/xtensa-esp32-elf/8.4.0/include')
    for (const dir of [platform, gcc, join(toolchain, 'bin'), join(toolchain, 'xtensa-esp32-elf/include/c++/8.4.0'),
      join(framework, 'libraries'), join(framework, 'cores/esp32'), join(framework, 'tools/sdk/esp32/include'),
      join(framework, 'tools/sdk/esp32s3/include')]) mkdirSync(dir, { recursive:true })
    writeFileSync(join(platform, 'platform.json'), JSON.stringify({version:'6.5.0'}))
    writeFileSync(join(framework, 'package.json'), JSON.stringify({version:'3.20014.231204'}))
    writeFileSync(join(toolchain, 'package.json'), JSON.stringify({name:'toolchain-xtensa-esp32', version:'8.4.0+2021r2-patch5'}))
    writeFileSync(join(toolchain, 'bin/xtensa-esp32-elf-g++'), '', {mode:0o755})
    expect(arduinoHeaders('esp32', packages).compiler).toContain(gcc)
    const s3 = arduinoHeaders('esp32s3', packages)
    expect(s3.compiler).toEqual([])
    expect(s3.provider).toBe('toolchain-xtensa-esp32s3@8.4.0+2021r2-patch5')
    expect(s3.framework).toContain(join(framework, 'cores/esp32'))
  } finally {
    rmSync(root, { recursive:true, force:true })
  }
})
