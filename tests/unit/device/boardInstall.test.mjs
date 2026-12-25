import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { boardValues, partitions } from '../../../__platforms/esp32/tools/install.mjs'
import { nvsImage } from '../../../__platforms/esp32/tools/nvs.mjs'
import { discover } from '../../../tools/device/discover.mjs'
import { boardInstallation, readDevice } from '../../../tools/device/inventoryReader.mjs'
import { resolve } from '../../../tools/device/resolve.mjs'
import { esp32 } from '../../../tools/device/adapters/esp32.mjs'

it('writes the same settings page as Espressif nvs_partition_gen', () => {
  const image = nvsImage({ WIFI_SSID: 'example net', WIFI_PASSWORD: 'p'.repeat(31), DS_KEY: 'k'.repeat(80) }, 0x5000)
  expect(createHash('sha256').update(image.subarray(0, 4096)).digest('hex')).toBe('8ea1f69d9187539d669222e4a8a5d2d601d523e62caa04be1f97b11cfbab8259')
  expect(() => nvsImage({ WIFI_SSID: '' }, 0x5000)).toThrow(/WIFI_SSID/)
  expect(() => nvsImage({ A_NAME_THAT_IS_TOO_LONG: 'x' }, 0x5000)).toThrow(/key/)
})

it('builds the example record, and keeps its install section out of the build', () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-record-'))
  copyFileSync('__platforms/esp32/devices/_example.yml', join(dir, 'example.yml'))
  const device = readDevice('example', { devicesDir: dir })
  rmSync(dir, { recursive: true })
  expect(device).not.toHaveProperty('install')
  const manifest = resolve(device, discover('.', 'esp32'), new Map(), [])
  expect(esp32.validate(manifest)).toEqual([])
  expect(JSON.stringify(manifest)).not.toMatch(/eink-panels|02:00:00/)
})

it('refuses an install section with a value in it', () => {
  const good = { mac: '02:00:00:00:00:01', values: '../screens/example.yml', key: 'eink-panels' }
  expect(boardInstallation(good)).toBe(good)
  for (const bad of [{ ...good, password: 'x' }, { ...good, mac: 'any' }, { ...good, values: 'secret' }, { ...good, key: '../x' }])
    expect(() => boardInstallation(bad)).toThrow(/install section/)
})

it('takes only the values the firmware asks for and names a missing one', () => {
  const header = 'read("DS_KEY", DS_KEY, sizeof(DS_KEY)); read("WIFI_SSID", read("WIFI_PASSWORD", read("DS_HOST",'
  const file = { provisioning: { wifi_ssid: 'n', wifi_password: 'p', ota_password: 'o' }, backend: { host: '192.0.2.10', port: 3111 } }
  expect(boardValues(header, file, 'k')).toEqual({ DS_KEY: 'k', WIFI_SSID: 'n', WIFI_PASSWORD: 'p', DS_HOST: '192.0.2.10' })
  expect(boardValues(header, file)).not.toHaveProperty('DS_KEY')
  expect(() => boardValues(header, { provisioning: {} })).toThrow(/WIFI_SSID, WIFI_PASSWORD, DS_HOST/)
  expect(() => boardValues(header, { ...file, backend: { port: 80 } })).toThrow(/3111/)
})

it('finds the settings and program partitions', () => {
  const csv = '# Name, Type\nnvs, data, nvs, 0x9000, 0x5000,\notadata, data, ota, 0xe000, 0x2000,\napp0, app, ota_0, 0x10000, 0x640000,\n'
  expect(partitions(csv)).toEqual({ nvs: { offset: '0x9000', size: 0x5000 }, otadata: { offset: '0xe000', size: 0x2000 }, app: { offset: '0x10000', size: 0x640000 } })
})
