/**
 * The words people type for each genre of the library, in the household tree at
 * `state/search/genre-words.yml`: `{ genres: { "<genre name>": ["word", ...] } }`. Written by
 * GenreVocabulary; a hand-edited entry stays as edited (a known genre is never asked again).
 */
import { readYamlFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';

export class YamlGenreWordsStore {
  #file;

  /** @param {{ file: string }} deps */
  constructor({ file }) {
    this.#file = file;
  }

  /** @returns {Object<string, string[]>} */
  load() {
    return readYamlFromPath(this.#file)?.genres ?? {};
  }

  save(genres) {
    saveYamlToPathAtomic(this.#file, { genres });
  }
}
