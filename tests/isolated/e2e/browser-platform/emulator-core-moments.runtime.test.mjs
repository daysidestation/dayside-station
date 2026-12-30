/**
 * What "Back to the exact moment" brings back, asked of the real cores: the start card promises that nothing is lost.
 *
 * The cores are not in the repository. Name a copy of the engine folder (`loader.js`, `emulator.min.js`,
 * `cores/*.protected-v1.data`) in EMULATOR_ENGINE_ROOT; without it these tests are skipped. The games are a few bytes
 * written here: a cartridge with battery memory that does nothing.
 */
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const engine = process.env.EMULATOR_ENGINE_ROOT;
// Said once, by the run itself and not by each worker. A skipped test in a long list is easy to miss.
if (!engine && process.env.TEST_WORKER_INDEX === undefined) {
  console.log('SKIPPED: saved games on the real emulator cores. Required before a release: set EMULATOR_ENGINE_ROOT to a copy of the engine folder.');
}
const sources = fileURLToPath(new URL('../../../../__app_modules/games/emulator/browser/core/', import.meta.url));
const origin = 'https://emulator-cores.example.test';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function gameBoy() {
  const rom = Buffer.alloc(0x8000);
  rom.set([0x00, 0xc3, 0x50, 0x01], 0x100); // nop; jp 0x150
  rom.set([0x03, 0x00, 0x02], 0x147); // MBC1 with battery memory, 32 KB, 8 KB of it
  rom.set([0x18, 0xfe], 0x150); // jr to itself
  let sum = 0;
  for (let at = 0x134; at < 0x14d; at += 1) sum = (sum - rom[at] - 1) & 0xff;
  rom[0x14d] = sum;
  return rom;
}
function gameBoyAdvance() {
  const rom = Buffer.alloc(0x8000);
  rom.writeUInt32LE(0xea00002e, 0); // b 0xc0
  rom[0xb2] = 0x96;
  // mov r0, #0x0e000000; mov r1, #0x5a; strb r1, [r0]; b to itself. The write tells the core that there is battery memory.
  [0xe3a0040e, 0xe3a0105a, 0xe5c01000, 0xeafffffe].forEach((word, index) => rom.writeUInt32LE(word, 0xc0 + index * 4));
  rom.write('SRAM_V113', 0x200, 'latin1');
  return rom;
}
function genesis() {
  const rom = Buffer.alloc(0x20000);
  rom.writeUInt32BE(0x00fffe00, 0); rom.writeUInt32BE(0x200, 4);
  rom.write('SEGA MEGA DRIVE ', 0x100, 'latin1');
  rom.writeUInt32BE(rom.length - 1, 0x1a4);
  rom.set([0x52, 0x41, 0xf8, 0x20], 0x1b0); // battery memory on the odd bytes
  rom.writeUInt32BE(0x200001, 0x1b4); rom.writeUInt32BE(0x203fff, 0x1b8);
  rom.write('JUE', 0x1f0, 'latin1');
  rom.set([0x60, 0xfe], 0x200); // bra to itself
  return rom;
}
const CORES = [
  { name: 'gambatte', core: 'gb', rom: gameBoy() },
  { name: 'mgba', core: 'gba', rom: gameBoyAdvance() },
  { name: 'genesis_plus_gx', core: 'segaMD', rom: genesis() },
];

async function boot(page, { name, core, rom }, variant) {
  const bundle = fs.readFileSync(path.join(engine, 'cores', `${name}-${variant}.protected-v1.data`));
  const provenance = { romHash: sha256(rom), core: { name, bundleHash: sha256(bundle), variant, format: 1 } };
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/') {
      return route.fulfill({ contentType: 'text/html', body: `<div id="game" style="width:640px;height:576px"></div><script type="module">
        import { prepareProtectedAssets, createNativeCheckpointBridge, assertProtectedBoot } from '/core/nativeCheckpoint.js';
        import { nativeExport } from '/core/nativeExport.js';
        window.region = (id) => { const module = window.EJS_emulator.gameManager.Module;
          return { bytes: module.HEAPU8, at: nativeExport(module, 'memory_data_v1')(id), size: nativeExport(module, 'memory_size_v1')(id) }; };
        const provenance = ${JSON.stringify(provenance)};
        const assets = await prepareProtectedAssets({ provenance, romUrl: '/rom', pathtodata: '/engine/' });
        Object.assign(window, { EJS_player: '#game', EJS_core: '${core}', EJS_gameUrl: assets.romFile, EJS_pathtodata: '/engine/', EJS_startOnLoaded: true,
          EJS_threads: false, EJS_volume: 0, EJS_disableDatabases: true, EJS_forceLegacyCores: ${variant !== 'wasm'}, EJS_paths: assets.paths,
          // As the player does it: paused as soon as the core says that it runs.
          EJS_onGameStart: () => {
            window.EJS_emulator.pause();
            assertProtectedBoot(window.EJS_emulator, assets);
            window.bridge = createNativeCheckpointBridge({ instance: window.EJS_emulator, provenance });
          } });
        const script = document.createElement('script'); script.src = '/engine/loader.js'; document.head.append(script);
      </script>` });
    }
    if (url.pathname === '/rom') return route.fulfill({ contentType: 'application/octet-stream', body: rom });
    const [, folder, ...rest] = url.pathname.split('/');
    const file = path.join({ core: sources, engine }[folder] ?? '/nowhere', ...rest);
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream', body: fs.readFileSync(file) });
  });
  await page.goto('about:blank');
  await page.goto(origin);
  await page.waitForFunction(() => window.bridge, null, { timeout: 60_000 });
}
/** The first bytes of the battery memory (0) or the working memory (2) of the running core. */
const memory = (page, id) => page.evaluate((region) => {
  const { bytes, at, size } = window.region(region);
  return at ? [...bytes.slice(at, at + Math.min(size, 64))] : [];
}, id);
/** The game runs for a moment. */
const play = (page) => page.evaluate(() => { window.EJS_emulator.play(); return new Promise((done) => { setTimeout(() => { window.EJS_emulator.pause(); done(); }, 500); }); });
const mark = (page, id, value) => page.evaluate(([region, byte]) => {
  const { bytes, at } = window.region(region);
  if (!at) throw new Error(`The core has no memory ${region}`);
  bytes.fill(byte, at, at + 64);
}, [id, value]);

test.describe('the exact moment on a real core', () => {
  test.skip(!engine, 'EMULATOR_ENGINE_ROOT names no engine');
  test.setTimeout(150_000);
  for (const game of CORES) for (const variant of ['wasm', 'legacy-wasm']) {
    test(`${game.name} ${variant}`, async ({ page }) => {
      await boot(page, game, variant);
      await play(page);
      await mark(page, 0, 0x3c); await mark(page, 2, 0x5d);
      const [moment, battery] = await page.evaluate(() => { const gm = window.EJS_emulator.gameManager; return [[...gm.getState()], [...gm.getSaveFile()]]; });
      await boot(page, game, variant);
      expect(await memory(page, 2)).not.toEqual(Array(64).fill(0x5d));
      const proof = await page.evaluate(([data, saved]) => window.bridge.restore({ kind: 'state', data: new Uint8Array(data), battery: new Uint8Array(saved) }), [moment, battery]);
      expect(proof, `${battery.length} bytes of battery memory`).toMatchObject({ status: 'ok', verified: true });
      expect(await memory(page, 2), 'where the player stood').toEqual(Array(64).fill(0x5d));
      expect(await memory(page, 0), 'the save made in the game').toEqual(Array(64).fill(0x3c));
      await play(page);
      expect(await memory(page, 0), 'the save made in the game, once it runs').toEqual(Array(64).fill(0x3c));
      await boot(page, game, variant);
      expect(await page.evaluate((saved) => window.bridge.restore({ kind: 'battery', data: new Uint8Array(saved) }), battery)).toMatchObject({ status: 'ok' });
      expect(await memory(page, 0), 'the save by itself').toEqual(Array(64).fill(0x3c));
    });
  }
});
