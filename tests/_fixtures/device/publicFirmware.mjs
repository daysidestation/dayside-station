import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

// Synthetic input only. Run the indexed generator in a fresh project with
// package lookup from the worktree, no inherited provisioning or output paths.
export function publicHeader(files, board) {
  const scanner = { name:'probe', mac:'02:00:00:00:00:01' }
  const input = {
    provisioning:{ wifi_ssid:'probe-only', wifi_password:'public-example' },
    backend:{ host:'example.invalid', port:8080 },
    device:{ id:'probe' }, ota:{ enabled:true, password:'public-example' },
    vehicles:{ probe:{} }, pressure_mats:{ probe:{} }, screen:'probe',
    relays:{ probe:{ scanner, route:'content', api_token:'x'.repeat(32) } },
    scales:{ probe:{ barcode:scanner } }, scanners:{ probe:{} },
    blasters:{ probe:{ codes:{ sample:[100,200,100,200] } } },
  }
  const staging = mkdtempSync(resolve('.public-firmware-'))
  const root = join(staging, board.destination, 'firmware')
  try {
    mkdirSync(join(root, 'include'), { recursive:true })
    mkdirSync(join(root, 'tools'))
    mkdirSync(join(root, 'src'))
    for (const name of ['src/main.cpp','src/MatEvents.h','src/MatSensor.h','include/PressureMatDetector.h',
      'platformio.ini','tools/gen-config.mjs']) {
      const path = board.fixed.moves['firmware/' + name] ?? join(board.destination, 'firmware', name)
      if (!files.has(path)) continue
      const output = join(staging, path)
      mkdirSync(dirname(output), { recursive:true })
      writeFileSync(output, files.get(path))
    }
    writeFileSync(join(root, 'probe.yml'), JSON.stringify(input))
    execFileSync(process.execPath, ['tools/gen-config.mjs', 'probe.yml'], { cwd:root, env:{} })
    const header = readFileSync(join(root, 'include/config.h'), 'utf8')
    return /^#define\s+WIFI_SSID\s+"probe-only"/m.test(header)
  } finally {
    rmSync(staging, { recursive:true, force:true })
  }
}
