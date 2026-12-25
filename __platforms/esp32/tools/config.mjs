import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { checkedEntry } from '../../../tools/device/discover.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const secret = 'DAYSIDE_PROVISIONING_CANARY_12345678'
export function scan(bytes) {
  if (bytes.includes(secret)) throw Error('Provisioning canary in build')
}

// Exercise the public generator with no private input or inherited environment.
// Replace network and peripheral placeholders with stable NVS buffers before C++ compilation.
export function header(project, manifest) {
  const drivers = manifest.profiles.map((p) => p.constraints.driver)
  const scanner = { name: 'scanner', mac: '02:00:00:00:00:01' }
  const ota = { enabled: true, password: secret }
  const scale = { ota }
  if (drivers.includes('scale'))
    scale.ble = {
      match_name: 'scale',
      service_uuid: '0000ffb0-0000-1000-8000-00805f9b34fb',
      notify_char: '0000ffb2-0000-1000-8000-00805f9b34fb',
    }
  if (drivers.includes('scanner')) scale.barcode = scanner
  const id = manifest.target.id
  if (!/^[\w.-]+$/.test(id)) throw Error('Invalid device id')
  const input = {
    provisioning: { wifi_ssid: secret, wifi_password: secret, ota_password: secret },
    backend: { host: secret, port: 3111 },
    device: { id },
    ota,
    vehicles: { [id]: {} },
    pressure_mats: { [id]: { ota } },
    screen: id,
    relays: { [id]: { scanner, route: 'content', api_token: secret } },
    scales: { [id]: scale },
    scanners: { [id]: { ota, serial: { rx_pin: 22, tx_pin: 19 } } },
    blasters: { [id]: { ota, codes: { sample: [100, 200, 100, 200] } } },
  }
  const stage = mkdtempSync(join(root, '.public-firmware-'))
  const cwd = join(stage, project.destination, 'firmware')
  try {
    mkdirSync(join(cwd, 'include'), { recursive: true })
    for (const file of [
      'tools/gen-config.mjs',
      'platformio.ini',
      'src/main.cpp',
      ...(Object.keys(project.fixed.moves).includes('firmware/src/MatEvents.h')
        ? ['src/MatSensor.h', 'src/MatEvents.h', 'include/PressureMatDetector.h']
        : []),
    ]) {
      const path = project.fixed.moves['firmware/' + file] ?? project.destination + '/firmware/' + file
      mkdirSync(join(stage, path, '..'), { recursive: true })
      writeFileSync(join(stage, path), readFileSync(join(root, checkedEntry(root, path))))
    }
    writeFileSync(join(cwd, 'public.yml'), JSON.stringify(input))
    writeFileSync(join(cwd, 'service.key'), 'dlsc1~' + secret)
    execFileSync(process.execPath, ['tools/gen-config.mjs', 'public.yml'], {
      cwd,
      env: { DAYSIDE_EINK_KEY_FILE: 'service.key' },
      stdio: 'pipe',
    })
    let source = readFileSync(join(cwd, 'include/config.h'), 'utf8')
    const reads = []
    for (const key of [
      'WIFI_SSID',
      'WIFI_PASSWORD',
      'BACKEND_HOST',
      'DS_HOST',
      'WS_HOST',
      'API_TOKEN',
      'OTA_PASSWORD',
      'BARCODE_MAC',
      'BARCODE_ID',
      'BARCODE_ROUTE',
      'SCANNER_MAC',
      'SCALE_MATCH_NAME',
    ]) {
      if ((key === 'SCALE_MATCH_NAME' && !scale.ble) || (key.startsWith('BARCODE_') && !scale.barcode)) continue
      source = source.replace(new RegExp('^#define +' + key + ' +.*$', 'm'), () => {
        const nvsKey = key === 'SCALE_MATCH_NAME' ? 'SCALE_NAME' : key
        if (Buffer.byteLength(nvsKey) >= 16) throw Error('NVS key exceeds 15 bytes')
        reads.push('read("' + nvsKey + '", ' + key + ', sizeof(' + key + '))')
        return 'static char ' + key + '[128];'
      })
    }
    // A service key is optional: a household without sign-in rules has none to store.
    const optional = []
    source = source.replace(/^#define +DS_KEY +.*$/m, () => {
      optional.push('read("DS_KEY", DS_KEY, sizeof(DS_KEY));')
      return 'static char DS_KEY[128];'
    })
    if (!reads.some((r) => r.includes('WIFI_PASSWORD'))) throw Error('Missing network provisioning')
    if (source.includes('static char API_TOKEN')) reads.push('strlen(API_TOKEN) >= 32')
    if (source.includes('CODE_0[]')) {
      source = source
        .replace(/^static const uint16_t [RI][FR]CODE_0.*$/m, '')
        .replace(/static const (?:Rf|Ir)Code [A-Z]+_CODES[\s\S]*$/, '')
      if (source.includes('sample')) throw Error('Unremoved placeholder')
      source += readFileSync(join(root, checkedEntry(root, '__platforms/esp32/capabilities/NamedCodes.h')), 'utf8')
      reads.push('loadCodes(store)')
    }
    scan(source)
    return (
      source +
      '\n#include <Preferences.h>\n' +
      `
static bool provisioned() {
  Preferences store;
  if (!store.begin("dayside", true)) return false;
  auto read = [&](const char* key, char* dest, size_t size) {
    return store.getString(key, dest, size) > 0 && dest[0] != 0;
  };
  ${optional.join('\n  ')}
  bool ok = ${reads.join(' &&\n    ')};
  store.end();
  return ok;
}
`
    )
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}
