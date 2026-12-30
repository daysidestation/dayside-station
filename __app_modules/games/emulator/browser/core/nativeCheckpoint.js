import { gameFileFailure } from './gameFile.js';
import { nativeExport, nativeExportName } from './nativeExport.js';
import { checkpointDigest, ownCheckpointBytes, validProvenance } from './checkpointClient.js';

const fail = message => Object.assign(new Error(message), { code: 'ECHECKPOINTRESTORE' });

// EJS core id → native core name of the patched `*.protected-v1.data` bundles
// (same table as the server's EmulatorCheckpointService CORE_NAMES).
const NATIVE_CORE_NAMES = Object.freeze({ gb: 'gambatte', gba: 'mgba', segaMD: 'genesis_plus_gx', segaGG: 'genesis_plus_gx' });
export const nativeCoreName = ejsCore => NATIVE_CORE_NAMES[ejsCore] ?? null;

/** Choose the actual native format before requesting its progress metadata. */
export function selectCheckpointVariant({ win = globalThis.window, preferred } = {}) {
  if (preferred != null) {
    if (!['wasm', 'legacy-wasm'].includes(preferred)) throw fail('Unsupported emulator variant');
    return preferred;
  }
  let context;
  try { context = win?.document?.createElement('canvas').getContext('webgl2'); }
  catch { return 'legacy-wasm'; }
  finally { context?.getExtension?.('WEBGL_lose_context')?.loseContext?.(); }
  return context ? 'wasm' : 'legacy-wasm';
}

/** Own and hash the actual boot inputs; EJS caches must never substitute them. */
export async function prepareProtectedAssets({ provenance, romUrl, pathtodata,
  fetchImpl = (...args) => globalThis.fetch(...args), cryptoImpl = globalThis.crypto,
  win = globalThis, timeoutMs = 60000 } = {}) {
  if (!validProvenance(provenance) || provenance.core.format !== 1) throw fail('Unsupported checkpoint core');
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => { reject(fail('Game verification timed out')); controller.abort(); }, timeoutMs);
  });
  const read = async (url, expected) => {
    const response = await Promise.race([fetchImpl(url, { cache: 'no-store', signal: controller.signal }), deadline]);
    if (!response?.ok) throw Object.assign(fail('Could not verify game assets'), { startFailure: url === romUrl ? gameFileFailure(response?.status) : undefined });
    const bytes = new Uint8Array(await Promise.race([response.arrayBuffer(), deadline]));
    if (!bytes.length || await checkpointDigest(bytes, cryptoImpl) !== expected) throw fail('Game or core bytes changed; hash does not match');
    return bytes;
  };
  try {
    const core = provenance.core;
    const path = pathtodata.endsWith('/') ? pathtodata : `${pathtodata}/`;
    const [rom, bundle] = await Promise.all([
      read(romUrl, provenance.romHash),
      read(`${path}cores/${core.name}-${core.variant}.protected-v1.data`, core.bundleHash),
    ]);
    const bootName = `verified-${provenance.romHash}-${cryptoImpl.randomUUID()}`;
    const bundleUrl = win.URL.createObjectURL(new win.Blob([bundle]));
    return {
      romFile: new win.File([rom], `${bootName}.rom`), bootName, provenance,
      // If EJS selects a different GL setting, it still cannot load different
      // bytes. An unsupported GL mode fails boot instead of changing provenance.
      paths: Object.fromEntries(['wasm', 'legacy-wasm', 'thread-wasm', 'thread-legacy-wasm'].map(variant => [`${core.name}-${variant}.data`, bundleUrl])),
      dispose() { win.URL.revokeObjectURL(bundleUrl); },
    };
  } finally { clearTimeout(timer); controller.abort(); }
}

/** EJS mutates a File input into its filename; read back its processed config.
 * The ROM hash in that name and per-boot blob URL distinguish overlapping boots.
 */
export function assertProtectedBoot(instance, assets) {
  const config = instance?.config, core = assets?.provenance?.core;
  const archive = core && `${core.name}-${core.variant}.data`;
  const gm = instance?.gameManager, savePath = gm?.getSaveFilePath?.();
  if (!core || !assets.bootName || !savePath?.startsWith('/data/saves/')
    || savePath.split('/').at(-1) !== `${assets.bootName}.srm` || !assets.romFile?.name || config?.gameUrl !== assets.romFile.name
    || config.disableDatabases !== true || instance.getCore?.() !== core.name
    || typeof assets.paths?.[archive] !== 'string' || config.filePaths?.[archive] !== assets.paths[archive]) {
    throw fail('The running emulator identity does not match the verified game assets');
  }
  // disableDatabases only controls EJS's asset databases. Its native save mount
  // still syncs IDBFS, so every boot gets a unique filename before native startup.
  // After checking that identity, detach the persistent mount without deleting
  // any old database data. All subsequent native file IO stays in MEMFS; the
  // verified checkpoint journal is the sole persistence path.
  const fs = gm.FS, mount = fs.lookupPath('/data/saves').node.mount;
  if (mount.mountpoint === '/data/saves' && mount.type === fs.filesystems.IDBFS) fs.unmount('/data/saves');
  if (fs.lookupPath('/data/saves').node.mount.type !== fs.filesystems.MEMFS) throw fail('Native save storage is not isolated');
  fs.mkdirTree(savePath.slice(0, savePath.lastIndexOf('/')));
  return true;
}

/** The protected native RPC runs synchronously while paused, with no game frame. */
export function createNativeCheckpointBridge({ instance, provenance, cryptoImpl = globalThis.crypto } = {}) {
  const gm = instance?.gameManager, module = gm?.Module;
  if (!validProvenance(provenance) || provenance.core.format !== 1
    || instance?.getCore?.() !== provenance.core.name
    || nativeExport(module, 'checkpoint_contract_version')?.() !== 1) throw fail('This emulator cannot verify saved progress');
  instance.pause();
  gm.clearEJSResetTimer();
  if (nativeExport(module, 'enable_checkpoint_protection_v1')?.() !== 1) throw fail('A previous load is still pending');
  let nextRequest = 0;
  // One core build carries one spelling for all of its exports.
  const prefix = nativeExportName(module, 'checkpoint_contract_version').replace('checkpoint_contract_version', '');
  const state = module.cwrap(`${prefix}restore_state_v1`, 'number', ['string', 'number']);
  const battery = module.cwrap(`${prefix}restore_battery_v1`, 'number', ['string', 'number']);
  /**
   * Before their first frame these cores report the largest battery memory a cartridge can have, and take back only
   * that much. What they save is shorter: the Genesis core leaves the blank end out, and the GBA core has found out
   * the real size by then. Blank is 0xff in both.
   */
  const wholeBattery = (bytes) => {
    const size = ['genesis_plus_gx', 'mgba'].includes(provenance.core.name) ? nativeExport(module, 'memory_size_v1')?.(0) ?? 0 : 0;
    if (bytes.length >= size) return bytes;
    const whole = new Uint8Array(size).fill(0xff);
    whole.set(bytes);
    return whole;
  };
  const load = (kind, bytes) => {
    const requestId = ++nextRequest;
    if (requestId > 0xffffffff) throw fail('Restore request limit reached');
    const path = kind === 'state' ? '/dayside-checkpoint-restore.state' : gm.getSaveFilePath();
    try {
      gm.FS.writeFile(path, kind === 'battery' ? wholeBattery(bytes) : bytes);
      const result = (kind === 'state' ? state : battery)(path, requestId);
      if (result !== 1 || nativeExport(module, 'restore_last_request_v1')?.() !== requestId) throw fail('Saved progress was not restored; existing saves are protected');
    } finally {
      try { gm.FS.unlink(path); } catch { /* MEMFS scratch cleanup only */ }
    }
    return requestId;
  };
  return {
    /**
     * `resume.battery` beside a state is the in-game save of the same capture. The GBA and Genesis cores leave it out
     * of their states: with the state alone the cartridge would be blank, and the next save would keep it so.
     */
    async restore(resume) {
      try {
        instance.pause(); gm.clearEJSResetTimer();
        if (resume?.kind === 'fresh') return { status: 'ok', verified: true, provenance, artifactHash: null, requestId: 0 };
        if (!['state', 'battery'].includes(resume?.kind)) throw fail('Unknown restore kind');
        const bytes = ownCheckpointBytes(resume.data);
        const artifactHash = await checkpointDigest(bytes, cryptoImpl);
        const inGame = resume.kind === 'state' ? ownCheckpointBytes(resume.battery) : null;
        let requestId = load(resume.kind, bytes);
        if (inGame) requestId = load('battery', inGame);
        return { status: 'ok', verified: true, provenance, artifactHash, requestId };
      } catch (error) {
        return { status: 'error', code: error.code || 'ECHECKPOINTRESTORE', error: error.message };
      }
    },
  };
}
