import { expect, it } from 'vitest'

import { readFileSync, mkdtempSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { discover } from '../../../tools/device/discover.mjs'
import { resolve } from '../../../tools/device/resolve.mjs'
import { projectFor } from '../../../tools/device/inventory.mjs'
import { registry } from '../../../tools/device/registry.mjs'
import { esp32, verifyBuild, validateBoard } from '../../../tools/device/adapters/esp32.mjs'

it('reports both owners of an exclusive UART', () => {
  const profiles = ['a', 'b'].map((id) => ({ id, constraints: { uart: 'UART1' } }))
  expect(validateBoard({ profiles }, { uarts: ['UART1'] })).toContainEqual({
    resource: 'UART1',
    owners: ['a', 'b'],
  })
})

const profiles = discover('.', 'esp32')
function selection(names, board = 'm5-atom-lite', variant) {
  return resolve(
    {
      id: 'fixture',
      platform: 'esp32',
      board: variant === 'native' ? undefined : board,
      variant,
      buildable: true,
      profiles: names,
      include: [],
      exclude: [],
      settings: {},
    },
    profiles,
    new Map(),
    [],
  )
}

it('validates pin, bus, radio, BLE capacity, driver identity and library contracts', () => {
  const constraints = { pins: [26], bus: 'I2C0', ble: 1, driver: 'd', libraries: { transport: '1' } }
  const profiles = [
    { id: 'a', constraints },
    {
      id: 'b',
      constraints: { ...constraints, pins: [26, 40], radio: 'classic', libraries: { transport: '2' } },
    },
  ]
  const errors = validateBoard(
    { profiles },
    { pins: [26], buses: ['I2C0'], ble: 1, libraries: new Map([['transport', '1']]) },
  )
  expect(errors.map((e) => e.resource).sort()).toEqual([
    'BLE',
    'GPIO26',
    'GPIO40',
    'I2C0',
    'd',
    'radio',
    'transport',
  ])
})

it('rejects incorrect boards and mixed projects before generation', () => {
  expect(esp32.validate(selection(['health/scale'], 'esp32dev'))).not.toEqual([])
  expect(esp32.validate(selection(['health/scale', 'media-library/barcode']))).not.toEqual([])
  expect(esp32.validate(selection(['health/scale'], 'm5-atom-lite', 'unmapped'))).not.toEqual([])
})

async function staged(manifest, check) {
  const dir = mkdtempSync(join(tmpdir(), 'esp32-public-'))
  try {
    await esp32.generate(manifest, dir)
    check(
      (file) => readFileSync(join(dir, file), 'utf8'),
      (file) => existsSync(join(dir, file)),
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

it('generates all ledger pairs, explicit source filters, exact dependencies and closed NVS startup', async () => {
  expect(registry.get('esp32').adapter).toBe(esp32)
  const pairs = new Set()
  for (const p of profiles.values()) {
    const project = projectFor('__platforms/esp32/targets/' + p.constraints.target)
    for (const [variant, recipe] of Object.entries(project.variants)) {
      pairs.add(project.destination + '/' + variant)
      await staged(selection([p.id], recipe.board, variant), (read, has) => {
        const ini = read('platformio.ini')
        expect(ini).toContain('[env:' + variant + ']')
        expect(ini).toMatch(/build_src_filter = \+</)
        expect(ini).not.toMatch(/@\^|\.git(?!#[a-f0-9]{40})/)
        if (!recipe.board) {
          expect(has('test/test_ble_status/test_main.cpp')).toBe(true)
          return
        }
        checkNvsKeys(read('include/config.h'))
        expect(read('include/config.h')).not.toMatch(/DAYSIDE_PROVISIONING_CANARY|#define WIFI_PASSWORD/)
        expect(read('include/config.h')).toContain('read("WIFI_PASSWORD"')
        expect(read('src/main.cpp')).toMatch(/while \(!provisioned\(\)\) delay\(1000\);\s+ownerSetup/)
        expect(has('src/ble_relay.cpp')).toBe(variant.endsWith('-ble'))
      })
    }
  }
  expect(pairs.size).toBe(21)
}, 30000)

it.each([
  [true, false],
  [false, true],
  [true, true],
])('only stages selected kitchen drivers scale=%s scanner=%s', async (scale, scanner) => {
  const names = [scale && 'health/scale', scanner && 'health/barcode-reader'].filter(Boolean)
  await staged(selection(names), (read, has) => {
    const config = read('include/config.h')
    checkNvsKeys(config)
    expect(config.includes('read("SCALE_NAME", SCALE_MATCH_NAME, sizeof(SCALE_MATCH_NAME))')).toBe(scale)
    for (const key of ['BARCODE_ID', 'BARCODE_ROUTE', 'BARCODE_MAC']) {
      expect(config.includes('read("' + key + '", ' + key + ', sizeof(' + key + '))')).toBe(scanner)
    }
    if (scanner) expect(config).not.toMatch(/#define BARCODE_(ID|ROUTE)|"content-barcode"/)
    expect(has('src/ScaleFrame.h')).toBe(scale)
    expect(has('src/KitchenHid.h')).toBe(scanner)
    expect(has('src/ScanOutbox.h')).toBe(scanner)
    expect(read('src/main.cpp').match(/KitchenRelay.h/g)).toHaveLength(1)
    expect(read('include/config.h')).toMatch(new RegExp('SCALE_ENABLED +' + Number(scale)))
    expect(read('include/config.h')).toMatch(new RegExp('BARCODE_ENABLED +' + Number(scanner)))
  })
})

it('rejects missing evidence, duplicate transport, mismatched linkage, oversized slots, logs and image canaries', () => {
  const log = 'RAM: (used 12 bytes from 100 bytes)\nFlash: (used 42 bytes from 100 bytes)'
  const map =
    'Linker script and memory map\nsrc/main.cpp.o\n .text._ZN12NimBLEDevice4initE\n .text._ZL8onNotify'
  const verify = (text, links, image) => verifyBuild(text, links, Buffer.from(image), ['scale'])
  expect(verify(log, map, 'image')).toEqual({ RAM: 12, Flash: 42 })
  expect(() => verify('', map, '')).toThrow(/RAM/)
  expect(() => verify(log.replace('12', '101'), map, '')).toThrow(/RAM/)
  expect(() => verify(log, map, 'z'.repeat(101))).toThrow(/Flash/)
  expect(() => verify(log, map + '\n .text._ZN12NimBLEDevice4initE', '')).toThrow(/transport/)
  expect(() => verify(log, map + '\n .text._ZL11hidNotifyCB', '')).toThrow(/scanner/)
  expect(() => verify(log, map.replace('8onNotify', 'absent'), '')).toThrow(/scale/)
  const canary = 'DAYSIDE_PROVISIONING_CANARY_12345678'
  expect(() => verify(log + canary, map, '')).toThrow(/canary/)
  expect(() => verify(log, map, canary)).toThrow(/canary/)
})

it('binds the discovered contribution to a single published header in its own owner', async () => {
  const { ownerHeader } = await import('../../../tools/device/firmwareEntry.mjs')
  const board = projectFor('__platforms/esp32/targets/kitchen-relay')
  const entry = profiles.get('app/wellness/health/scale').entry
  const wrapper = '#include "../kitchen/KitchenRelay.h"\n'
  expect(ownerHeader(board, entry, wrapper)).toBe(board.fixed.moves['firmware/src/KitchenRelay.h'])
  expect(ownerHeader(board, entry, wrapper + wrapper)).toBeUndefined()
  expect(ownerHeader(board, entry, '#include "ScaleFrame.h"\n')).toBeUndefined()
  expect(ownerHeader(board, entry.replace('health', 'fitness'), wrapper)).toBeUndefined()
})

// NVS_KEY_NAME_MAX_SIZE includes the terminating NUL. The IR and RF
// codebook keys append an index bounded by the unsigned byte count.
function checkNvsKeys(config) {
  const keys = [...config.matchAll(/(?:read|store\.get\w+)\("([^"]+)"/g)].map(([, key]) => key)
  for (const [, prefix] of config.matchAll(/"([^"\n]+)" \+ index/g)) keys.push(prefix + '254')
  expect(keys).toContain('WIFI_PASSWORD')
  for (const key of keys) expect(Buffer.byteLength(key), key).toBeLessThan(16)
}
