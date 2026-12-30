import path from 'node:path';
import yaml from 'js-yaml';
import { readDirectory, readTextFromPath } from '#system/utils/FileIO.mjs';
import { IEmulatorConfigRepository } from "../application/ports/IEmulatorConfigRepository.mjs";

/** Filesystem adapter for emulator manifests and shell configuration. */
export class FilesystemEmulatorConfigRepository extends IEmulatorConfigRepository {
  #emulationDir;
  #logger;
  /** Files already reported as broken, until they can be read again. */
  #reported = new Set();

  constructor({ emulationDir, logger = null } = {}) {
    super();
    if (!emulationDir) throw new Error('FilesystemEmulatorConfigRepository requires emulationDir');
    this.#emulationDir = emulationDir;
    this.#logger = logger;
  }

  /** Parsed YAML, or null when the file is absent or is not valid YAML (which is reported). */
  #readOptionalYaml(filePath) {
    let source;
    try {
      source = readTextFromPath(filePath);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      this.#reported.delete(filePath);
      return null;
    }
    try {
      const parsed = yaml.load(source) ?? null;
      this.#reported.delete(filePath);
      return parsed;
    } catch (error) {
      this.#reportBroken(filePath, { line: (error?.mark?.line ?? -1) + 1 });
      return null;
    }
  }

  /** One warning per broken file, not one per read. The parser's message quotes the file, so it is left out. */
  #reportBroken(filePath, detail) {
    if (this.#reported.has(filePath)) return;
    this.#reported.add(filePath);
    this.#logger?.warn?.('emulator.config.file_unreadable', { file: path.relative(this.#emulationDir, filePath), ...detail });
  }

  readManifests() {
    let entries;
    try {
      entries = readDirectory(this.#emulationDir, { withFileTypes: true });
    } catch (error) {
      if (error?.code === 'ENOENT') return [];
      throw error;
    }

    const manifests = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const systemDir = path.join(this.#emulationDir, entry.name);
      let files;
      try {
        files = readDirectory(systemDir);
      } catch {
        continue;
      }
      const yamlFiles = files
        .filter((file) => file.endsWith('.yml') || file.endsWith('.yaml'))
        .sort();
      if (yamlFiles.length === 0) continue;
      const manifestPath = path.join(systemDir, yamlFiles[0]);
      let manifest;
      try {
        manifest = this.#readOptionalYaml(manifestPath);
      } catch (error) {
        this.#reportBroken(manifestPath, { code: error?.code ?? null });
        continue;
      }
      if (!manifest) continue;
      manifests.push({ system: manifest.system || entry.name, dir: entry.name, manifest });
    }
    return manifests;
  }

  readInputConfig() { return this.#readOptionalYaml(path.join(this.#emulationDir, 'input.yml')); }
  readConsolesConfig() { return this.#readOptionalYaml(path.join(this.#emulationDir, 'consoles.yml')); }
  readSettingsConfig() { return this.#readOptionalYaml(path.join(this.#emulationDir, 'settings.yml')); }
  readEffectsConfig() { return this.#readOptionalYaml(path.join(this.#emulationDir, 'effects.yml')); }
  readHandheldConfig() { return this.#readOptionalYaml(path.join(this.#emulationDir, 'handheld.yml')); }

  /**
   * A game's sidecar (memory map + bindings), e.g. `gb/roms/SuperMarioLand.yml`.
   * `relPath` is relative to the system folder and must stay inside it.
   * @returns {object|null} parsed YAML, or null when absent/unreadable
   */
  readGameSidecar(dir, relPath) {
    if (typeof dir !== 'string' || typeof relPath !== 'string' || !relPath) return null;
    const systemDir = path.resolve(this.#emulationDir, dir);
    const target = path.resolve(systemDir, relPath);
    if (!target.startsWith(systemDir + path.sep)) return null;
    return this.#readOptionalYaml(target);
  }
}

export default FilesystemEmulatorConfigRepository;
