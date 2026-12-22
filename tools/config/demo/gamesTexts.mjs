/** The demo's party-game packs. Every prompt and clue is our own wording. */

const surface = (presenter) => [{ id: 'party-games', presenter, authority_modes: ['remote'], inputs: ['touch', 'keyboard', 'gamepad'] }];
const manifest = (id, presenter, rest = {}) => ({
  schema_version: 2, id, version: 1, surfaces: surface(presenter), result_schema: 'gaming-result/v1', capabilities: {}, ...rest,
});

/** gaming/manifests/<id>.yml: which screen presents each kind of game, and who it needs. */
export const MANIFESTS = [
  manifest('jeopardy', 'jeopardy-board', {
    setup: { kind: 'teams' }, capabilities: { setup_versions: { jeopardy_flow_version: 2 } },
  }),
  manifest('charades', 'charades-stage', {
    setup: { kind: 'individuals' },
    capabilities: {
      history_policy: { legacy_setup_field: 'charades_history_policy' },
      clue_history: { setup_field: 'charades_history_ids' },
      per_participant_presentation: {
        setup_field: 'charades_presentation', schema: 'charades-presentation/v1', modes: ['text', 'reader', 'image'],
      },
    },
  }),
  manifest('draw-and-act', 'activity-party-stage', { setup: { kind: 'individuals-or-teams', host_modes: ['human'] } }),
  manifest('dice', 'polyhedral-dice'),
  manifest('who-goes-first', 'household-selector', { setup: { kind: 'none', candidate_source: 'household-members' } }),
];

const VALUES = [100, 200, 300];
/** A category from [clue, answer] pairs; `*` before a clue marks the daily double. */
const category = (name, pairs) => ({
  name,
  clues: pairs.map(([clue, answer], index) => ({
    value: VALUES[index], clue: clue.replace(/^\*/, ''), answer, ...(clue.startsWith('*') ? { daily_double: true } : {}),
  })),
});
const board = (name, multiplier, categories) => ({ name, mode: 'turns', multiplier, penalize_wrong: false, categories });

const HOUSE_FAVORITES = {
  title: 'House Favorites',
  catalog: { title: 'Quiz Night: House Favorites', description: 'Spinach, honey, music and the sea', round_count: 2 },
  rounds: [
    board('Round One', 1, [
      category('In the Kitchen', [
        ['Bees make this. One member of this family has opinions about it.', 'Honey'],
        ['*A leafy green that shrinks to nothing in the pan', 'Spinach'],
        ['Flour, water, salt and this make bread rise', 'Yeast'],
      ]),
      category('Out at Sea', [
        ['The left side of a boat, when you face the front', 'Port'],
        ['The pull of this makes the tides', 'The moon'],
        ['A tower with a lamp that warns ships off the rocks', 'A lighthouse'],
      ]),
      category('Music Room', [
        ['The number of black and white keys on a full piano', '88'],
        ['This sign makes a note half a step higher', 'A sharp'],
        ['A piece in three-four time that people dance to in circles', 'A waltz'],
      ]),
      category('In the Woods', [
        ['The bird that says "who"', 'An owl'],
        ['Count these in a stump to learn the age of a tree', 'Rings'],
        ['An archer keeps arrows in this', 'A quiver'],
      ]),
    ]),
    board('Round Two', 2, [
      category('Shapes and Sums', [
        ['A shape with six sides', 'A hexagon'],
        ['Seven times eight', '56'],
        ['*The only even prime number', 'Two'],
      ]),
      category('Weather Report', [
        ['Water falling as small lumps of ice', 'Hail'],
        ['You see this before you hear the thunder', 'Lightning'],
        ['A spinning column of air that reaches the ground', 'A tornado'],
      ]),
      category('Up in Space', [
        ['The planet we are sitting on', 'Earth'],
        ['The planet best known for its rings', 'Saturn'],
        ['The star nearest to us', 'The sun'],
      ]),
      category('Opposites', [
        ['The opposite of nocturnal', 'Diurnal'],
        ['The opposite of maximum', 'Minimum'],
        ['The opposite of transparent', 'Opaque'],
      ]),
    ]),
  ],
  final: { category: 'Animals', clue: 'The largest animal that has ever lived, as far as anyone knows', answer: 'The blue whale' },
};

const CLUES_AND_PUZZLES = {
  title: 'Clues and Puzzles',
  catalog: { title: 'Quiz Night: Clues and Puzzles', description: 'For people who read the last page first', round_count: 1 },
  rounds: [
    board('The Case Opens', 1, [
      category('Riddles', [
        ['It has hands but cannot clap', 'A clock'],
        ['The more you take, the more you leave behind', 'Footsteps'],
        ['*It has cities but no houses, and rivers but no water', 'A map'],
      ]),
      category('Chess Table', [
        ['The only piece that can jump over others', 'The knight'],
        ['The number of squares on the board', '64'],
        ['The king and rook move together in this', 'Castling'],
      ]),
      category('Words', [
        ['A word that reads the same backward and forward', 'A palindrome'],
        ['A word that means the same as another', 'A synonym'],
        ['Spell "stressed" backward and you get these', 'Desserts'],
      ]),
      category('Lab Notes', [
        ['A tool that makes small things look larger', 'A microscope'],
        ['Water boils at this many degrees Celsius at sea level', '100'],
        ['The ridges on a fingertip leave this behind', 'A fingerprint'],
      ]),
    ]),
  ],
  final: { category: 'Codes', clue: 'The code made only of dots and dashes', answer: 'Morse code' },
};

const DRAW_AND_ACT = {
  title: 'Draw and Act',
  catalog: { title: 'Draw and Act', description: 'Draw some, act some, argue about the points', round_count: 2 },
  challenges: [
    ['draw', 'A lighthouse in a storm', ['It is tall', 'Ships look for it']],
    ['charades', 'Eating something far too hot', ['It is about dinner']],
    ['draw', 'A bear on a bicycle', ['It has two wheels']],
    ['charades', 'Trying to sneak past a sleeping dog', ['Be very careful']],
    ['draw', 'A piano on the moon', ['It has 88 keys']],
    ['charades', 'Opening a jar that will not open', ['Try harder']],
    ['draw', 'A sandwich with one bite missing', ['It is lunch']],
    ['charades', 'Walking a very large, very keen dog', ['Hold on tight']],
    ['draw', 'A treasure map', ['X helps']],
    ['charades', 'Shooting an arrow and missing', ['Aim first']],
    ['draw', 'A snail winning a race', ['It is slow']],
    ['charades', 'Conducting an orchestra', ['Wave your arms']],
  ].map(([activity, prompt, hints], index) => ({ id: `draw-and-act-${index + 1}`, activity, prompt, hints })),
};

/** gaming/games/<id>/: the rules a game plays by, and its content. */
export const GAMES = [
  { id: 'jeopardy:house-favorites', module: 'jeopardy', experience: 'jeopardy', rules: {}, content: { ...HOUSE_FAVORITES, id: 'house-favorites' } },
  { id: 'jeopardy:clues-and-puzzles', module: 'jeopardy', experience: 'jeopardy', rules: {}, content: { ...CLUES_AND_PUZZLES, id: 'clues-and-puzzles' } },
  {
    id: 'charades:family-night', module: 'activity-party', experience: 'charades',
    rules: {
      activities: ['charades'], competition: false, rounds: 1, timer_ms: 60000, turn_selection: 'seeded-rounds', clues_per_turn: 2,
      guessing_music: { source: 'program:music-box', volume: 0.25, order: 'shuffle', repeat: 'one', memory: 'session' },
    },
    content: {
      title: 'Charades', clue_bank: 'charades/clues.yml',
      catalog: { title: 'Charades', description: 'Act it out. No words, no pointing at the thing.', round_count: 1 },
    },
  },
  {
    id: 'draw-and-act:rainy-day', module: 'activity-party', experience: 'draw-and-act',
    rules: { activities: ['draw', 'charades'], rounds: 2, timer_ms: 60000, correct_points: 1, challenge_selection: 'seeded' },
    content: DRAW_AND_ACT,
  },
  {
    id: 'dice:table-dice', module: 'dice', experience: 'dice', rules: { default_notation: '2d6', presets: ['1d6', '2d6', '1d20', '4d6'] },
    content: { title: 'Table Dice', catalog: { title: 'Table Dice', description: 'For the board games with a missing die' } },
  },
  {
    id: 'who-goes-first:household', module: 'selector', experience: 'who-goes-first', rules: { maximum_candidates: 12 },
    content: { title: 'Who Goes First?', catalog: { title: 'Who Goes First?', description: 'Settles it in one press' } },
  },
];

const ACTING = [
  'Brushing your teeth', 'Riding a horse', 'Making pancakes', 'Walking a tightrope', 'Rowing a boat', 'Playing the piano',
  'Catching a very slippery fish', 'Looking for lost keys', 'Climbing a ladder', 'Being a robot who needs oil', 'Untangling string lights',
  'Swimming underwater', 'Shooting a bow and arrow', 'Lifting something heavy', 'Waking up late', 'A cat who hears the food tin',
  'Sneaking a cookie', 'Building a snowman', 'Reading a scary book', 'Solving a mystery', 'Watering a garden', 'Blowing up a balloon',
  'Getting stuck in a doorway', 'Tasting something sour',
];
const EASY = ['Cat', 'Bee', 'Hop', 'Nap', 'Fish', 'Bear', 'Duck', 'Sing'];

const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="400" height="400"><rect width="200" height="200" fill="#fff"/><g fill="#111" stroke="#111" stroke-width="8" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>\n`;
/** Plain pictures for people who do not read yet: [id, words, drawing]. */
export const PICTURES = [
  ['fish', 'A fish', svg('<ellipse cx="88" cy="100" rx="58" ry="36"/><path d="M140 100 180 66V134Z"/><circle cx="58" cy="92" r="5" fill="#fff" stroke="#fff"/>')],
  ['snake', 'A snake', svg('<path fill="none" stroke-width="18" d="M30 140q22-50 46 0t46 0 46-20"/><circle cx="170" cy="112" r="13"/>')],
  ['ball', 'Bouncing a ball', svg('<circle cx="100" cy="80" r="42"/><path fill="none" d="M50 170h100M70 150h60"/>')],
  ['tree', 'A tree', svg('<circle cx="100" cy="72" r="48"/><path stroke-width="20" d="M100 110v66"/>')],
  ['boat', 'A boat', svg('<path d="M30 130h140l-26 36H56Z"/><path d="M96 34v84H44Z"/>')],
  ['bird', 'A bird', svg('<ellipse cx="96" cy="104" rx="48" ry="32"/><circle cx="142" cy="74" r="20"/><path d="M160 70l24 8-24 8ZM52 96 20 74v48Z"/><path fill="none" d="M88 136v32M108 136v32"/>')],
];

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** content/games/charades/clues.yml */
export const CHARADES_CLUES = {
  version: 1,
  clues: [
    ...ACTING.map((text) => ({ id: slug(text), text, category: 'actions', level: 'family' })),
    ...EASY.map((text) => ({ id: `easy-${slug(text)}`, text, category: 'early-reader', level: 'easy' })),
    ...PICTURES.map(([id, text]) => ({ id: `picture-${id}`, text, category: 'pictures', level: 'easy', image: `images/${id}.svg` })),
  ],
};

/** Arcade titles in the play record. They are made up, so there is no game file behind them. */
export const ARCADE_TITLES = {
  barnacle: { contentId: 'arcade:homebrew/barnacle-bounce', title: 'Barnacle Bounce' },
  whistle: { contentId: 'arcade:homebrew/whistle-stop-racer', title: 'Whistle Stop Racer' },
  turnip: { contentId: 'arcade:homebrew/turnip-tumble', title: 'Turnip Tumble' },
  lantern: { contentId: 'arcade:homebrew/lantern-cave', title: 'Lantern Cave' },
  honey: { contentId: 'arcade:homebrew/honeycomb-hop', title: 'Honeycomb Hop' },
};
