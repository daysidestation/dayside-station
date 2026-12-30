import { isAtRestorePoint } from '../domain/restorePoint.mjs';
import { progressTime } from '../domain/captureTime.mjs';
import { putBack, sameProvenance, whatToContinue } from '../domain/savedGame.mjs';
import { createDisplayNames } from './displayNames.mjs';

const CORE_NAMES = Object.freeze({ gb: 'gambatte', gba: 'mgba', segaMD: 'genesis_plus_gx', segaGG: 'genesis_plus_gx' });
/**
 * The name of the core a game's saves are kept under, or null when its core has no protected save contract
 * (NES and SNES today). `system` is the game's entry in the config's `systems`.
 */
export function protectedCoreName(game, system) {
  const name = CORE_NAMES[game?.core || system?.core] || system?.nativeCore;
  return name && /^[a-z0-9_-]+$/i.test(name) ? name : null;
}
const keepsProgress = (game) => ['state', 'battery'].includes(game?.saveMode);
/** Whether a game's progress can be saved from the web player: it keeps some, and its core has a save contract. */
export function savesHere(game, system) {
  return keepsProgress(game) && protectedCoreName(game, system) !== null;
}
const error = (code, message) => Object.assign(new Error(message), { code });
async function resourceBytes(resource) {
  const chunks = [];
  let size = 0;
  for await (const chunk of resource.open()) {
    size += chunk.length;
    if (size > 8 * 1024 * 1024) throw error('ECHECKPOINTINVALID', 'Save exceeds the supported size');
    chunks.push(Buffer.from(chunk));
  }
  if (!size) throw error('ECHECKPOINTCORRUPT', 'An existing save file is empty');
  return Buffer.concat(chunks);
}

const artifactsOf = ({ snapshot, battery }) => {
  const artifact = bytes => (bytes ? { bytes: bytes.length } : null);
  return { snapshot: artifact(snapshot), battery: artifact(battery) };
};
/** When a person last played: a save that was put back or brought in was played from then on. Null when nobody knows. */
const playedAt = record => (['save', 'baseline'].includes(record.kind) ? progressTime(record) : record.createdAt);

/** Where a save was played and who started that sitting. Without `playedBy` (a migration) nobody can say. */
function originOf(playedBy, { core }) {
  if (!playedBy) return {};
  const { actor, deviceId } = playedBy;
  return { origin: { runtime: 'web', deviceId, actor, madeBy: { core: core.name, build: core.bundleHash } } };
}

/** Identity, compatible asset provenance, migration and explicit progress operations. */
export class EmulatorCheckpointService {
  #checkpoints; #saves; #assets; #loadConfig; #makeId; #names;
  /** `names` is `createDisplayNames`; without it people keep their id and devices have no name. */
  constructor({ checkpointRepository, saveRepository, assetRepository, loadConfig, makeId,
    names = createDisplayNames({ personName: id => id, deviceName: async () => null }) }) {
    if (!checkpointRepository || !saveRepository || !assetRepository || typeof loadConfig !== 'function' || typeof makeId !== 'function') {
      throw new Error('EmulatorCheckpointService requires checkpoint, save, asset and configuration ports');
    }
    this.#checkpoints = checkpointRepository;
    this.#saves = saveRepository;
    this.#assets = assetRepository;
    this.#loadConfig = loadConfig;
    this.#makeId = makeId;
    this.#names = names;
  }
  async #context(key, variant = 'wasm') {
    if (!['wasm', 'legacy-wasm'].includes(variant)) throw error('ECHECKPOINTINVALID', 'Unknown core variant');
    const config = this.#loadConfig();
    const game = config.games?.find(item => item.id === key.gameId && item.system === key.system);
    if (!game) throw error('ENOENT', 'Unknown emulator game');
    if (game.saveOwner && String(key.user).toLowerCase() !== String(game.saveOwner).toLowerCase()) throw error('ESAVEOWNER', 'Save belongs to another player');
    if (!keepsProgress(game)) throw error('ECHECKPOINTINVALID', 'This game does not support saving');
    const coreName = protectedCoreName(game, config.systems?.[key.system]);
    if (!coreName) throw error('ECHECKPOINTINVALID', 'This emulator core has no protected save contract');
    const provenance = {
      romHash: await this.#assets.getResourceDigest(this.#assets.getRomResource(key)),
      core: { name: coreName,
        bundleHash: await this.#assets.getResourceDigest(this.#assets.getEngineResource(`cores/${coreName}-${variant}.protected-v1.data`)),
        format: 1, variant,
      },
    };
    return { saveMode: game.saveMode, provenance };
  }
  async #legacy(key, mode) {
    const read = async (getResource) => {
      let resource;
      try { resource = getResource(); }
      catch (err) { if (err.code === 'ENOENT') return null; throw err; }
      // A resource that disappeared or failed mid-read is an error, not absence.
      return resourceBytes(resource);
    };
    const snapshot = await read(() => this.#saves.getStateResource({ ...key, slot: 'auto' }));
    const battery = mode === 'battery' ? await read(() => this.#saves.getSaveResource(key)) : null;
    return snapshot || battery ? { snapshot, battery } : null;
  }
  async #description(key, { variant = 'wasm' } = {}, includeArtifacts = true) {
    key = { ...key, user: String(key.user).toLowerCase() };
    const context = await this.#context(key, variant);
    // Establish the new protocol before inspecting legacy bytes. All legacy
    // writers share this boundary, so migration cannot race a half-written pair.
    await this.#checkpoints.protect(key);
    let head = includeArtifacts ? await this.#checkpoints.read(key) : await this.#checkpoints.readMetadata(key);
    if (!head) {
      const legacy = await this.#legacy(key, context.saveMode);
      if (legacy) {
        try {
          head = await this.#checkpoints.commit(key, { ...legacy, ...this.#timesOf(key, artifactsOf(legacy)), expectedRevision: null,
            provenance: context.provenance, captureId: this.#makeId(), sessionId: this.#makeId(), sequence: 0, kind: 'baseline',
          });
        } catch (err) {
          if (err.code !== 'ECHECKPOINTCONFLICT') throw err;
          head = await this.#checkpoints.read(key);
        }
      }
    }
    head = this.#dated(key, head);
    return { ...context, head, compatible: !head || sameProvenance(head.provenance, context.provenance) };
  }
  /** The latest progress, with what the start card says about it: when and where it was last played, and the way back. */
  async read(key, options) {
    const description = await this.#description(key, options);
    const { head } = description;
    const played = head && head.kind !== 'reset';
    const point = await this.#restorePoint(key, description);
    return { ...description,
      lastPlayedAt: played ? playedAt(head) : null,
      lastDevice: played ? await this.#names.device(head.origin?.deviceId) : null,
      restorePoint: point && { ...point, actorName: this.#names.person(point.actor) } };
  }
  /**
   * When a person last played a game, where, and what there is to continue; null when they have no saved game. It
   * reads and checks the same bytes as `read`, so a save that cannot be opened is an error here too, but it only
   * looks: it neither protects nor migrates. Files from before versioned saves count when `read` would take them over.
   * @param {string} saveMode  the game's
   * @returns {Promise<{ at: string|null, deviceId: string|null, has: { save: boolean, moment: boolean } }|null>}
   */
  async savedGame(key, saveMode) {
    key = { ...key, user: String(key.user).toLowerCase() };
    const record = this.#dated(key, await this.#checkpoints.read(key) ?? await this.#unversioned(key, saveMode));
    if (!record) return null;
    const has = whatToContinue(saveMode, record);
    if (!has.save && !has.moment) return null;
    return { at: playedAt(record), deviceId: record.origin?.deviceId ?? null, has };
  }
  /** A save migrated before its times were kept with it gets them from its files, as long as those are still there. */
  #dated(key, record) {
    return record?.kind === 'baseline' && !record.capturedAt ? { ...record, ...this.#timesOf(key, record.artifacts) } : record;
  }
  /** The old files in the form of the save that `read` would make of them, or null. */
  async #unversioned(key, saveMode) {
    const legacy = await this.#legacy(key, saveMode);
    return legacy && { kind: 'baseline', createdAt: null, artifacts: artifactsOf(legacy) };
  }
  /** When the old files behind a save were last written, where known. A file of another size is no longer that save. */
  #timesOf(key, artifacts) {
    const files = this.#saves.describeUnversioned(key);
    const written = name => (artifacts[name] && files[name]?.bytes === artifacts[name].bytes ? files[name].writtenAt : null);
    const batteryAt = written('battery'), capturedAt = [written('snapshot'), batteryAt].filter(Boolean).sort().at(-1);
    return { ...(capturedAt ? { capturedAt } : {}), ...(batteryAt ? { batteryAt } : {}) };
  }
  /**
   * The way back to offer: none when the game is already there, when that save is damaged, or when this game or core
   * can open nothing of it. `resumes` says what it opens: the exact moment, when the save was made by this very core,
   * or else the save in the game. `at` is when that was made, or null.
   */
  async #restorePoint(key, { head, saveMode, provenance }) {
    const point = head?.restorePoint;
    if (!point || isAtRestorePoint(head, point)) return null;
    key = { ...key, user: String(key.user).toLowerCase() };
    let source;
    try { source = this.#dated(key, await this.#checkpoints.readRecoveryRevision(key, point.revision)); }
    catch (err) { if (err.code === 'ECHECKPOINTCORRUPT') return null; throw err; }
    const has = whatToContinue(saveMode, source);
    const way = { revision: point.revision, actor: point.actor };
    if (has.moment && sameProvenance(source.provenance, provenance)) return { ...way, resumes: 'moment', at: progressTime(source) };
    if (has.save && source.provenance.romHash === provenance.romHash) return { ...way, resumes: 'save', at: source.batteryAt ?? null };
    return null;
  }
  #requiredBytes(mode, captured, { importOnly = false } = {}) {
    const valid = value => value instanceof Uint8Array && value.length > 0 && value.length <= 8 * 1024 * 1024;
    if (mode === 'state' ? !valid(captured.snapshot)
      : (!valid(captured.battery) || (!importOnly && !valid(captured.snapshot)))) {
      throw error('ECHECKPOINTINVALID', 'Required save data was not captured');
    }
  }
  /** `payload.playedBy` is `{ actor, deviceId }` from the access policy, here and in repair and recover. */
  async #write(key, { playedBy, ...payload }, kind) {
    const description = await this.#description(key, { variant: payload.provenance?.core?.variant }, kind === 'save');
    if (!sameProvenance(payload.provenance, description.provenance)) throw error('ECHECKPOINTCOMPAT', 'The game or emulator changed; recover explicitly');
    if (kind === 'save' && !description.compatible) throw error('ECHECKPOINTCOMPAT', 'Existing progress requires explicit compatible recovery');
    if (kind !== 'reset') this.#requiredBytes(description.saveMode, payload, { importOnly: kind === 'import' });
    return this.#checkpoints.commit({ ...key, user: String(key.user).toLowerCase() }, { ...payload, kind,
      snapshot: kind === 'reset' ? null : payload.snapshot,
      battery: kind === 'reset' ? null : payload.battery,
      provenance: description.provenance, ...originOf(playedBy, description.provenance),
    });
  }
  commit(key, payload) { return this.#write(key, payload, 'save'); }
  reset(key, payload) { return this.#write(key, payload, 'reset'); }
  import(key, payload) { return this.#write(key, payload, 'import'); }
  async history(key) {
    await this.#context(key);
    return this.#checkpoints.history({ ...key, user: String(key.user).toLowerCase() });
  }
  async revision(key, revision) {
    await this.#context(key);
    return this.#checkpoints.readRevision({ ...key, user: String(key.user).toLowerCase() }, revision);
  }
  async inspectRecovery(key, options = {}) {
    // Preserve legacy progress before a claim/recovery can supersede it. A
    // damaged head remains inspectable; other I/O failures still fail closed.
    let context;
    try { const description = await this.#description(key, options, false); context = { saveMode: description.saveMode, provenance: description.provenance }; }
    catch (error) { if (error.code !== 'ECHECKPOINTCORRUPT') throw error; context = await this.#context(key, options.variant); }
    return { ...context, ...await this.#checkpoints.inspectRecovery({ ...key, user: String(key.user).toLowerCase() }) };
  }
  async recoveryRevision(key, revision) {
    await this.#context(key);
    return this.#checkpoints.readRecoveryRevision({ ...key, user: String(key.user).toLowerCase() }, revision);
  }
  async repair(key, { playedBy, ...payload }) {
    const context = await this.#context(key, payload.provenance?.core?.variant);
    const normalized = { ...key, user: String(key.user).toLowerCase() };
    const source = payload.sourceRevision ? await this.#checkpoints.readRecoveryRevision(normalized, payload.sourceRevision) : null;
    if (!source && !['import', 'reset'].includes(payload.intent)) throw error('ECHECKPOINTINVALID', 'An explicit repair selection is required');
    if (!source && payload.intent === 'import') this.#requiredBytes(context.saveMode, payload, { importOnly: true });
    if (!sameProvenance(payload.provenance, context.provenance) || (source && source.provenance.romHash !== context.provenance.romHash)) {
      throw error('ECHECKPOINTCOMPAT', 'This checkpoint belongs to a different game');
    }
    return this.#checkpoints.repairHead(normalized, { ...payload, provenance: context.provenance, ...originOf(playedBy, context.provenance) });
  }
  async recover(key, { playedBy, ...payload }) {
    const description = await this.#description(key, { variant: payload.provenance?.core?.variant }, false);
    const normalized = { ...key, user: String(key.user).toLowerCase() };
    const source = this.#dated(normalized, await this.#checkpoints.readRecoveryRevision(normalized, payload.sourceRevision));
    if (!sameProvenance(payload.provenance, description.provenance) || source.provenance.romHash !== description.provenance.romHash) {
      throw error('ECHECKPOINTCOMPAT', 'This checkpoint belongs to a different game');
    }
    // Recovery is explicit, preserves the original record and still uses CAS.
    return this.#checkpoints.commit(normalized, { ...payload, ...putBack(source, description.provenance),
      snapshot: source.snapshot, battery: source.battery, provenance: description.provenance,
      ...originOf(playedBy, description.provenance),
      kind: source.kind === 'reset' ? 'reset' : 'recover', restoredFrom: source.revision,
    });
  }
}
