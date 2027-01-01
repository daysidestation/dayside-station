// __backend/src/1_adapters/persistence/yaml/YamlUserProfileDatastore.mjs
import { getLinkStatsIfPresent, readYamlFromPath, saveYamlToPath } from '#system/utils/FileIO.mjs';
import { isRecord } from '#system/utils/canonicalJson.mjs';

function loadProfile(file) {
  try {
    // An unreadable or dangling entry must keep its name and original bytes.
    if (!getLinkStatsIfPresent(file)) return null;
    const value = readYamlFromPath(file);
    if (isRecord(value)) return value;
  } catch {
    // YAML errors can contain identifiers and other private profile data.
  }
  throw new Error('Cannot update an unreadable or invalid profile');
}

/**
 * YamlUserProfileDatastore
 *
 * YAML-backed persistence for a single user's profile.yml. Resolves the path via
 * the configService user-dir SSOT; YAML (de)serialization is delegated to FileIO.
 * `load`/`save` are injectable so the read/write surface is unit-testable without
 * touching disk.
 *
 * Path: data/users/<username>/profile.yml
 *
 * @module adapters/persistence/yaml
 */
export class YamlUserProfileDatastore {
  #configService;
  #load;
  #save;
  #assertWritable;

  constructor({ configService, load = loadProfile, save = saveYamlToPath, assertWritable = () => {} }) {
    if (!configService || typeof configService.getUserDir !== 'function') {
      throw new Error('YamlUserProfileDatastore: configService with getUserDir() is required');
    }
    this.#configService = configService;
    this.#load = load;
    this.#save = save;
    this.#assertWritable = assertWritable;
  }

  #pathFor(username) {
    return `${this.#configService.getUserDir(username)}/profile.yml`;
  }

  /** @returns {object|null} parsed profile, or null when the file is absent */
  readProfile(username) {
    return this.#readAt(this.#pathFor(username));
  }

  #readAt(file) {
    const profile = this.#load(file);
    if (profile !== null && !isRecord(profile)) throw new Error('Expected a profile mapping');
    return profile;
  }

  /** Persist the full profile object back to disk. */
  writeProfile(username, profile) {
    this.#assertWritable();
    if (!isRecord(profile)) throw new Error('Expected a profile mapping');
    // Direct writes must also refuse a damaged file, even after a prior read.
    const file = this.#pathFor(username);
    this.#readAt(file);
    this.#save(file, profile);
  }
}
