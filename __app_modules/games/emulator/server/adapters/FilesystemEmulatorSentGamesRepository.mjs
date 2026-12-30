import path from 'node:path';
import { readTextFromPath, writeFile } from '#system/utils/FileIO.mjs';
import { IEmulatorSentGamesRepository } from '../application/ports/IEmulatorSentGamesRepository.mjs';

/** Games sent to screens, as JSON at `<emulation>/_state/sent-games.json`. */
export class FilesystemEmulatorSentGamesRepository extends IEmulatorSentGamesRepository {
  #file;

  constructor({ emulationDir } = {}) {
    super();
    if (!emulationDir) throw new Error('FilesystemEmulatorSentGamesRepository requires emulationDir');
    this.#file = path.join(emulationDir, '_state', 'sent-games.json');
  }

  read() {
    let text;
    try { text = readTextFromPath(this.#file); } catch (error) {
      if (error?.code === 'ENOENT') return [];
      throw error;
    }
    return JSON.parse(text);
  }

  write(grants) {
    writeFile(this.#file, `${JSON.stringify(grants, null, 2)}\n`);
  }
}

export default FilesystemEmulatorSentGamesRepository;
