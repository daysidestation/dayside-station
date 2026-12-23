/** The demo's party-game packs and charades clues, from content/games. */
import fs from 'node:fs';
import { readContent } from './content.mjs';

const DRAWINGS = new URL('../../../__docs/configuration/demo/content/games/drawings/', import.meta.url);
const { packs, screens } = readContent('games/packs');
const clues = readContent('games/charades-clues');

/** gaming/manifests/<id>.yml: which screen presents each kind of game, and who it needs. */
export const MANIFESTS = screens.map(({ id, presenter, ...rest }) => ({
  schema_version: 2, id, version: 1,
  surfaces: [{ id: 'party-games', presenter, authority_modes: ['remote'], inputs: ['touch', 'keyboard', 'gamepad'] }],
  result_schema: 'gaming-result/v1', capabilities: {}, ...rest,
}));

/** gaming/games/<id>/: the rules a game plays by, and its content. */
export const GAMES = packs.map((name) => readContent(`games/packs/${name}`));

/** Plain drawings for people who do not read yet, by file name. */
export const DRAWN = Object.fromEntries(clues.pictures.map(({ picture }) => [`${picture}.svg`, fs.readFileSync(new URL(`${picture}.svg`, DRAWINGS), 'utf8')]));

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** content/games/charades/clues.yml */
export const CHARADES_CLUES = {
  version: 1,
  clues: [
    ...clues.actions.map((text) => ({ id: slug(text), text, category: 'actions', level: 'family' })),
    ...clues.easyWords.map((text) => ({ id: `easy-${slug(text)}`, text, category: 'early-reader', level: 'easy' })),
    ...clues.pictures.map(({ picture, words }) => ({ id: `picture-${picture}`, text: words, category: 'pictures', level: 'easy', image: `images/${picture}.svg` })),
  ],
};
