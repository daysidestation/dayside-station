import path from 'node:path';
import YAML from 'yaml';
import crypto from 'node:crypto';
import { canonicalStringify } from "../../../portable/kernel/canonical.mjs";
import { ensureDir, readDirectory, readTextFromPath } from '#system/utils/FileIO.mjs';

const ID = /^[a-z][a-z0-9-]{0,63}$/;
const SETUP_KINDS = new Set(['none', 'individuals', 'teams', 'individuals-or-teams']);
const HOST_MODES = new Set(['human', 'computer', 'ai-assisted']);
const AUTHORITY_MODES = new Set(['remote', 'checkpointed-local', 'ephemeral']);

const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
// A session setup field a capability names (the ruleset's own vocabulary).
const SETUP_FIELD = /^[a-z][a-z0-9_]{0,63}$/;
const MODE = /^[a-z][a-z0-9-]{0,31}$/;
const SCHEMA = /^[a-z][a-z0-9-]{0,63}\/v[1-9][0-9]*$/;

/**
 * What a session of this experience may carry, declared rather than inferred from
 * its id (see the party games `experienceCapabilities`). The known capabilities are
 * checked; one this build does not know is kept as authored, so a manifest written
 * for a newer build still loads. A null `capabilities` is no capabilities.
 */
function validCapabilities(capabilities) {
  if (!record(capabilities)) return false;
  const { history_policy: history, clue_history: clues, per_participant_presentation: presentation, setup_versions: versions } = capabilities;
  if (history !== undefined && history !== true && !(record(history) && SETUP_FIELD.test(String(history.legacy_setup_field ?? '')))) return false;
  if (clues !== undefined && !(record(clues) && SETUP_FIELD.test(String(clues.setup_field ?? '')))) return false;
  if (presentation !== undefined && !(record(presentation)
    && SETUP_FIELD.test(String(presentation.setup_field ?? ''))
    && SCHEMA.test(String(presentation.schema ?? ''))
    && Array.isArray(presentation.modes) && presentation.modes.length > 0
    && presentation.modes.every((mode) => typeof mode === 'string' && MODE.test(mode))
    && new Set(presentation.modes).size === presentation.modes.length)) return false;
  if (versions !== undefined && !(record(versions)
    && Object.entries(versions).every(([field, version]) => SETUP_FIELD.test(field) && Number.isInteger(version) && version >= 1))) return false;
  return true;
}

function validate(manifest, source) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error(`Gaming experience manifest must be an object: ${source}`);
  if (!ID.test(String(manifest.id || ''))) throw new Error(`Gaming experience manifest id is invalid: ${source}`);
  if (!Number.isInteger(manifest.version) || manifest.version < 1) throw new Error(`Gaming experience manifest version is invalid: ${source}`);
  if (!Array.isArray(manifest.surfaces) || manifest.surfaces.length === 0) throw new Error(`Gaming surfaces are required: ${source}`);
  for (const surface of manifest.surfaces) {
    if (!record(surface) || !ID.test(String(surface.id || '')) || !ID.test(String(surface.presenter || ''))) throw new Error(`Gaming surface is invalid: ${source}`);
    if (!Array.isArray(surface.authority_modes) || surface.authority_modes.length === 0 || surface.authority_modes.some((mode) => !AUTHORITY_MODES.has(mode))) throw new Error(`Gaming surface authority_modes are invalid: ${source}`);
    if (!Array.isArray(surface.inputs) || surface.inputs.some((input) => typeof input !== 'string' || input === '')) throw new Error(`Gaming surface inputs are invalid: ${source}`);
    if (surface.renderer_embeddings != null && (!Array.isArray(surface.renderer_embeddings) || surface.renderer_embeddings.some((embedding) => !record(embedding) || !ID.test(String(embedding.id || '')) || (embedding.optional != null && typeof embedding.optional !== 'boolean')))) throw new Error(`Gaming renderer embeddings are invalid: ${source}`);
  }
  if (manifest.result_schema !== 'gaming-result/v1') throw new Error(`Gaming result_schema is invalid: ${source}`);
  if (manifest.theme != null && !record(manifest.theme)) throw new Error(`Gaming theme must be an object: ${source}`);
  if (manifest.input_profile != null && !record(manifest.input_profile)) throw new Error(`Gaming input_profile must be an object: ${source}`);
  if (manifest.setup != null) {
    if (!record(manifest.setup) || !SETUP_KINDS.has(manifest.setup.kind)) throw new Error(`Gaming setup kind is invalid: ${source}`);
    if (manifest.setup.host_modes != null && (!Array.isArray(manifest.setup.host_modes) || manifest.setup.host_modes.some((mode) => !HOST_MODES.has(mode)))) throw new Error(`Gaming host modes are invalid: ${source}`);
    if (manifest.setup.verifier != null && manifest.setup.verifier !== 'opponent') throw new Error(`Gaming verifier policy is invalid: ${source}`);
  }
  // `capabilities: null` (or `~`) reads as absent, as the party games resolver reads it.
  if (manifest.capabilities != null && !validCapabilities(manifest.capabilities)) throw new Error(`Gaming capabilities are invalid: ${source}`);
  const authored = structuredClone(manifest);
  const hash = crypto.createHash('sha256').update(canonicalStringify(authored)).digest('hex');
  return Object.freeze({ ...authored, hash });
}

/** Mounted authored-artifact repository. Application source defines no experiences. */
export class YamlGamingExperienceManifestStore {
  constructor({ manifestsDir }) {
    if (!manifestsDir) throw new Error('manifestsDir is required');
    this.manifestsDir = manifestsDir;
    ensureDir(manifestsDir);
  }

  list() {
    return readDirectory(this.manifestsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.ya?ml$/i.test(entry.name))
      .map((entry) => validate(YAML.parse(readTextFromPath(path.join(this.manifestsDir, entry.name)), { uniqueKeys: true }), entry.name))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  get(id, version = null) {
    if (!ID.test(String(id))) return null;
    return this.list().find((manifest) => manifest.id === id && (version == null || manifest.version === version)) || null;
  }
}
