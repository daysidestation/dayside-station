#!/usr/bin/env node
// Build one board from its device record and install it.
//
//   node __platforms/esp32/tools/install.mjs <id> --devices DIR --out DIR --usb PORT
//   node __platforms/esp32/tools/install.mjs <id> --devices DIR --out DIR --wifi [HOST]
//
// --usb  The first install, or new private values. Checks the board's MAC against the
//        record, then writes the program and the private values.
// --wifi Later versions. Sends the program only, which holds no private value. Keeps
//        trying until the board answers, because a battery board is asleep most of the time.
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parse } from 'yaml'
import { run } from '../../../tools/device/cli.mjs'
import { boardInstallation, readDevice } from '../../../tools/device/inventoryReader.mjs'
import { nvsImage } from './nvs.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const packages = join(root, '.superpowers/esp32-build/core/packages')
const PORT = 3111 // The station port the public firmware is built with.

/** The values the built firmware asks for, taken from the board's private file. */
export function boardValues(header, file, key) {
  const names = [...header.matchAll(/read\("(\w+)"/g)].map(([, name]) => name)
  const { provisioning = {}, backend = {} } = file
  if (backend.port !== undefined && Number(backend.port) !== PORT) throw Error('The firmware calls port ' + PORT)
  const known = {
    WIFI_SSID: provisioning.wifi_ssid,
    WIFI_PASSWORD: provisioning.wifi_password,
    OTA_PASSWORD: provisioning.ota_password,
    DS_HOST: backend.host,
    WS_HOST: backend.host,
    BACKEND_HOST: backend.host,
    DS_KEY: key,
  }
  const missing = names.filter((name) => !known[name] && name !== 'DS_KEY')
  if (missing.length) throw Error('The private file has no value for ' + missing.join(', '))
  return Object.fromEntries(names.filter((name) => known[name]).map((name) => [name, String(known[name])]))
}

/** Where a partition table puts the stored settings and the program. */
export function partitions(csv) {
  const rows = csv.split('\n').filter((line) => line.trim() && !line.startsWith('#'))
    .map((line) => line.split(',').map((cell) => cell.trim()))
  const find = (subtype) => {
    const row = rows.find(([, , sub]) => sub === subtype)
    if (!row) throw Error('No ' + subtype + ' partition')
    return { offset: row[3], size: Number(row[4]) }
  }
  return { nvs: find('nvs'), otadata: find('ota'), app: find('ota_0') }
}

function python() {
  return readFileSync('/opt/homebrew/bin/pio', 'utf8').split('\n')[0].slice(2).trim()
}

async function built(id, devices, out) {
  const args = [id, '--devices', devices]
  if ((await run(['build', ...args, '--out', out])) !== 0) throw Error('Build failed')
  let manifest = ''
  await run(['inspect', ...args, '--json'], { stdout: (text) => (manifest = text) })
  const { target } = JSON.parse(manifest)
  const folder = join(out, createHash('sha256').update(JSON.stringify(target)).digest('hex'))
  const { stage, path, digest } = JSON.parse(readFileSync(join(folder, 'current.json'), 'utf8'))
  if (createHash('sha256').update(readFileSync(path)).digest('hex') !== digest) throw Error('The build changed')
  return { stage, path, config: JSON.parse(readFileSync(join(stage, 'selection.json'), 'utf8')).config }
}

function overUsb({ stage, path, config }, install, values, port) {
  const esptool = (...args) =>
    execFileSync(python(), [join(packages, 'tool-esptoolpy/esptool.py'), '--port', port, ...args], { encoding: 'utf8' })
  const mac = esptool('read_mac').match(/MAC: *([0-9a-f:]{17})/i)?.[1].toLowerCase()
  if (mac !== install.mac) throw Error('This is board ' + mac + ', not ' + install.mac)
  const framework = join(packages, 'framework-arduinoespressif32/tools/partitions')
  const table = partitions(readFileSync(join(framework, config['board_build.partitions']), 'utf8'))
  const private_ = mkdtempSync(join(tmpdir(), 'board-values-'))
  try {
    chmodSync(private_, 0o700)
    const nvs = join(private_, 'nvs.bin')
    writeFileSync(nvs, nvsImage(values, table.nvs.size), { mode: 0o600 })
    const log = esptool('--baud', '460800', '--after', 'hard_reset', 'write_flash', '--flash_size', 'keep',
      config.board === 'm5stack-atom' || config.board === 'esp32dev' ? '0x1000' : '0x0', join(dirname(path), 'bootloader.bin'),
      '0x8000', join(dirname(path), 'partitions.bin'),
      table.nvs.offset, nvs,
      table.otadata.offset, join(framework, 'boot_app0.bin'),
      table.app.offset, path)
    if (log.match(/Hash of data verified/g)?.length !== 5) throw Error('The board did not confirm every part')
  } finally {
    rmSync(private_, { recursive: true, force: true })
  }
  return stage
}

async function overWifi({ path }, password, host) {
  const tools = join(packages, 'framework-arduinoespressif32/tools/espota.py')
  const send = join(root, '__platforms/esp32/targets/pressure-mat-relay/firmware/tools/espota-stdin.py')
  const deadline = Date.now() + 7 * 60 * 60 * 1000 // Past the longest sleep between wakes.
  for (let first = true; Date.now() < deadline; first = false) {
    const { status, stderr, stdout } = await new Promise((done) => {
      const child = spawn(python(), [send, host, path, tools], { stdio: 'pipe' })
      const text = { stdout: '', stderr: '' }
      for (const name of ['stdout', 'stderr']) child[name].on('data', (data) => (text[name] += data))
      child.on('close', (code) => done({ status: code, ...text }))
      child.stdin.on('error', () => {})
      child.stdin.end(password + '\n')
    })
    if (status === 0) return
    if (/authentication failed/i.test(stderr + stdout)) throw Error('The board refused the password')
    if (first) console.log(host + ' is asleep or out of reach. Trying until it answers.')
    await new Promise((next) => setTimeout(next, 5000))
  }
  throw Error(host + ' never answered')
}

async function main(argv) {
  const flag = (name) => {
    const at = argv.indexOf(name)
    return at < 0 ? undefined : argv[at + 1]?.startsWith('--') ? '' : (argv[at + 1] ?? '')
  }
  const [id] = argv
  const [devices, out, usb, wifi] = ['--devices', '--out', '--usb', '--wifi'].map(flag)
  if (!id || id.startsWith('--') || !devices || !out || Boolean(usb) === (wifi !== undefined))
    throw Error('Use install.mjs ID --devices DIR --out DIR, then --usb PORT or --wifi [HOST]')
  const { record, platform } = readDevice(id, { devicesDir: devices })
  if (platform !== 'esp32' || !record.install) throw Error('This record has no install section for a board')
  const install = boardInstallation(record.install)
  const file = parse(readFileSync(resolve(devices, install.values), 'utf8')) ?? {}
  if (file.screen !== undefined && file.screen !== id) throw Error('The private file is for another device')
  const keys = process.env.DAYSIDE_KEYS_DIR ?? join(homedir(), '.config/dayside/keys')
  const key = install.key && readFileSync(join(keys, install.key + '.key'), 'utf8').trim()
  const artifact = await built(id, devices, resolve(out))
  const values = boardValues(readFileSync(join(artifact.stage, 'include/config.h'), 'utf8'), file, key)
  if (usb) {
    overUsb(artifact, install, values, usb)
    console.log(id + ' installed over USB with ' + Object.keys(values).join(', '))
  } else {
    if (!values.OTA_PASSWORD) throw Error('This board takes no updates over Wi-Fi')
    await overWifi(artifact, values.OTA_PASSWORD, wifi || id + '.local')
    console.log(id + ' updated over Wi-Fi')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch((error) => {
    // A failed tool's own message can hold its arguments. Print only the last line it said.
    const said = error.stdout?.toString().trim().split('\n').at(-1)
    console.error('Not installed: ' + (said || error.message))
    process.exitCode = 1
  })
