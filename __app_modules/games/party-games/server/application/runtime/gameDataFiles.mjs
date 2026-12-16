/**
 * Where party games keeps its household data, relative to the household
 * folder, for a housekeeping run that migrates it: the game definitions
 * (`<folder>/<id>/<file>`) and the experience manifests (`<folder>/<name>`,
 * exactly the files the gaming manifest store loads: any name ending `.yml`
 * or `.yaml`, either case). A launcher's housekeeping is handed this layout
 * by composition and names none of it; party games is its only owner.
 */
export const GAME_DEFINITIONS_FOLDER = 'gaming/games';
export const GAME_DEFINITION_FILE = 'rules.yml';
export const GAME_MANIFESTS_FOLDER = 'gaming/manifests';

/** The item type's data files a housekeeping step may touch (the agenda's IItemTypeFiles). */
export function createGameDataFiles() {
  return Object.freeze({
    definitions: Object.freeze({
      folder: GAME_DEFINITIONS_FOLDER,
      file: GAME_DEFINITION_FILE,
      segment: /^[A-Za-z0-9][A-Za-z0-9_:.-]{0,127}$/,
    }),
    manifests: Object.freeze({
      folder: GAME_MANIFESTS_FOLDER,
      file: /\.ya?ml$/i,
    }),
  });
}
