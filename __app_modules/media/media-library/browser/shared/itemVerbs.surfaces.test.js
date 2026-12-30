// One table for the verbs (itemVerbs.js): no Library surface writes a play label of its own.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const BROWSER = join(dirname(fileURLToPath(import.meta.url)), '..');
const SURFACES = ['actions', 'browse', 'cast', 'fleet', 'habits', 'house', 'household', 'peek', 'search', 'share', 'shared', 'shell', 'today'];
const TABLE = 'shared/itemVerbs.js';

/** Words about no one item: a file and the exact words. */
const NOT_AN_ITEM = {
  'shell/FleetView.jsx': ['Play something on'],
  'shell/TransportBar.jsx': ['Play the queue'],
  'house/HouseQuietControls.jsx': ['Resume all ('],
  'shell/FlingButton.jsx': ['Play on a screen'], // everything in this browser's queue
  'habits/playDestination.js': ["verb = 'Play'"], // labelsFor's own default: goes with the last caller below
};

/** Still to switch to the table. Take a file off this list when it has. */
const TO_SWITCH = [
  // Today, the Catalog, shelf pages and History
  'browse/HomeView.jsx', 'browse/useHomeTiles.jsx', 'browse/HomeTile.jsx', 'browse/HistoryView.jsx', 'browse/BrowseView.jsx',
  'browse/browseHeaderModel.js', 'today/OccasionTiles.jsx',
  // Games on screens
  'actions/ItemDestinationPicker.jsx', 'browse/GameActionRow.jsx',
];

const VERB = '(?:Play|Resume|Read|Listen)';
const OWN_WORDS = [
  new RegExp(`['"\`>}]\\s*${VERB}(?=[ '"\`<…]|$)`), // a string, or text in a tag
  new RegExp(`^\\s*${VERB}( [a-z].*)?$`), // text on a line of its own
  new RegExp(`\\^${VERB}`), // one verb put in another's place
  /labelsFor\(\w+\)\.sentence|\bsentence\b.*= labelsFor\(\w+\)/, // the verb left to its default, Play
];

/** The lines that write a verb. A line with Pause is the transport's own pair (Pause, Resume), the same for every kind. */
function ownWords(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, '')).split('\n')
    .map((line, index) => ({ line: line.replace(/(^|\s)\/\/.*$/, ''), number: index + 1 }))
    .filter(({ line }) => !line.includes('Pause') && OWN_WORDS.some((words) => words.test(line)))
    .map(({ line, number }) => ({ number, line: line.trim() }));
}

const files = SURFACES.flatMap((folder) => {
  try { return readdirSync(join(BROWSER, folder), { recursive: true }).map((name) => join(folder, name)); } catch { return []; }
}).filter((name) => /\.jsx?$/.test(name) && !/\.(test|audit)\./.test(name)).map((name) => relative('.', name));
const hits = new Map(files.filter((name) => name !== TABLE)
  .map((name) => [name, ownWords(readFileSync(join(BROWSER, name), 'utf8'))]).filter(([, found]) => found.length));

describe('the verb on a play control comes from the table', () => {
  it.each([
    ["<Button>Play here</Button>", 1], ["label: 'Read on…'", 1], ['title={`Play ${title}`}', 1], ["sentence.replace(/^Play/, words)", 1],
    ['  Listen again', 1], ['labelsFor(item).sentence', 1],
    ["on.paused ? 'Resume' : 'Pause'", 0], ['// Play here', 0], ['<PlayChoice item={item}>', 0], ['label={words.sentence}', 0],
  ])('%s', (line, found) => expect(ownWords(line)).toHaveLength(found));

  it('no surface writes its own', () => {
    const own = [...hits].filter(([name]) => !TO_SWITCH.includes(name))
      .flatMap(([name, found]) => found.filter(({ line }) => !NOT_AN_ITEM[name]?.some((words) => line.includes(words)))
        .map(({ number, line }) => `${name}:${number} ${line}`));
    expect(own, 'take the words from shared/itemVerbs.js').toEqual([]);
  });

  it('a file that has switched is off the list', () => {
    expect(TO_SWITCH.filter((name) => files.includes(name) && !hits.has(name))).toEqual([]);
  });
});
