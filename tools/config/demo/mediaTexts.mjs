/**
 * Words and tunes for the demo's media library. Every song and poem here is in
 * the public domain; the tunes are typed out as notes and played by tones.mjs.
 */

const AMAZING = `D4 G4/2 B4/0.5 G4/0.5 B4/2 A4 G4/2 E4 D4/2 D4 G4/2 B4/0.5 G4/0.5 B4/2 A4 D5/5
  B4 D5/2 B4/0.5 G4/0.5 B4/2 A4 G4/2 E4 D4/2 D4 G4/2 B4/0.5 G4/0.5 B4/2 A4 G4/5`;
const JOY_A = 'E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 E4/1.5 D4/0.5 D4/2';
const JOY_B = 'E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 D4/1.5 C4/0.5 C4/2';
const JOYFUL = `${JOY_A} ${JOY_B} D4 D4 E4 C4 D4 E4/0.5 F4/0.5 E4 C4 D4 E4/0.5 F4/0.5 E4 D4 C4 D4 G3/2 ${JOY_B}`;
const ABIDE = `E4/2 E4 D4 C4/2 G4/2 A4 G4 G4 F4 E4/4 E4/2 F4 G4 A4/2 G4/2 F4 D4 E4 F#4 G4/4
  E4/2 E4 D4 C4/2 G4/2 G4 F4 F4 E4 D4/4 D4/2 E4 F4 E4 D4 C4 F4 E4/2 D4/2 C4/4`;
const TWINKLE = `C4 C4 G4 G4 A4 A4 G4/2 F4 F4 E4 E4 D4 D4 C4/2 G4 G4 F4 F4 E4 E4 D4/2
  G4 G4 F4 F4 E4 E4 D4/2 C4 C4 G4 G4 A4 A4 G4/2 F4 F4 E4 E4 D4 D4 C4/2`;
const ROW = `C4/1.5 C4/1.5 C4 D4/0.5 E4/1.5 E4 D4/0.5 E4 F4/0.5 G4/3
  C5/0.5 C5/0.5 C5/0.5 G4/0.5 G4/0.5 G4/0.5 E4/0.5 E4/0.5 E4/0.5 C4/0.5 C4/0.5 C4/0.5 G4 F4/0.5 E4 D4/0.5 C4/3`;
const MARY = `E4 D4 C4 D4 E4 E4 E4/2 D4 D4 D4/2 E4 G4 G4/2 E4 D4 C4 D4 E4 E4 E4 E4 D4 D4 E4 D4 C4/4`;
const LONDON = `G4/1.5 A4/0.5 G4 F4 E4 F4 G4/2 D4 E4 F4/2 E4 F4 G4/2 G4/1.5 A4/0.5 G4 F4 E4 F4 G4/2 D4/2 G4/2 E4 C4/3`;
const FRERE = `C4 D4 E4 C4 C4 D4 E4 C4 E4 F4 G4/2 E4 F4 G4/2 G4/0.5 A4/0.5 G4/0.5 F4/0.5 E4 C4
  G4/0.5 A4/0.5 G4/0.5 F4/0.5 E4 C4 C4 G3 C4/2 C4 G3 C4/2`;
const SILENT = `G4/1.5 A4/0.5 G4 E4/3 G4/1.5 A4/0.5 G4 E4/3 D5/2 D5 B4/3 C5/2 C5 G4/3
  A4/2 A4 C5/1.5 B4/0.5 A4 G4/1.5 A4/0.5 G4 E4/3 A4/2 A4 C5/1.5 B4/0.5 A4 G4/1.5 A4/0.5 G4 E4/3
  D5/2 D5 F5/1.5 D5/0.5 B4 C5/3 E5/3 C5/1.5 G4/0.5 E4 G4/1.5 F4/0.5 D4 C4/6`;
const JINGLE = `E4 E4 E4/2 E4 E4 E4/2 E4 G4 C4/1.5 D4/0.5 E4/4 F4 F4 F4/1.5 F4/0.5 F4 E4 E4 E4/0.5 E4/0.5
  E4 D4 D4 E4 D4/2 G4/2 E4 E4 E4/2 E4 E4 E4/2 E4 G4 C4/1.5 D4/0.5 E4/4
  F4 F4 F4/1.5 F4/0.5 F4 E4 E4 E4/0.5 E4/0.5 G4 G4 F4 D4 C4/4`;
const DECK_A = `G4/1.5 F4/0.5 E4 D4 C4 D4 E4 C4 D4/0.5 E4/0.5 F4/0.5 D4/0.5 E4/1.5 D4/0.5 C4 B3 C4/2`;
const DECK = `${DECK_A} ${DECK_A} D4/1.5 E4/0.5 F4 D4 E4/1.5 F4/0.5 G4 D4 E4/0.5 F#4/0.5 G4 A4/0.5 B4/0.5 C5 B4 A4 G4/2
  G4/1.5 F4/0.5 E4 D4 C4 D4 E4 C4 A4/0.5 A4/0.5 A4/0.5 A4/0.5 G4/1.5 F4/0.5 E4 D4 C4/2`;

export const SONG_SETS = [
  {
    id: 'hymn', kind: 'hymns', description: 'Three old hymns with their tunes',
    songs: [
      { number: 1, title: 'Amazing Grace', lyricist: 'John Newton', composer: 'Traditional', bpm: 84, tune: AMAZING, verses: [
        ['Amazing grace! how sweet the sound', 'That saved a wretch like me!', 'I once was lost, but now am found,', 'Was blind, but now I see.'],
        ["'Twas grace that taught my heart to fear,", 'And grace my fears relieved;', 'How precious did that grace appear', 'The hour I first believed!'],
        ['Through many dangers, toils and snares,', 'I have already come;', "'Tis grace hath brought me safe thus far,", 'And grace will lead me home.'],
      ] },
      { number: 2, title: 'Joyful, Joyful, We Adore Thee', lyricist: 'Henry van Dyke', composer: 'Ludwig van Beethoven', bpm: 116, tune: JOYFUL, verses: [
        ['Joyful, joyful, we adore Thee,', 'God of glory, Lord of love;', 'Hearts unfold like flowers before Thee,', 'Opening to the sun above.', 'Melt the clouds of sin and sadness;', 'Drive the dark of doubt away;', 'Giver of immortal gladness,', 'Fill us with the light of day!'],
        ['All Thy works with joy surround Thee,', 'Earth and heaven reflect Thy rays,', 'Stars and angels sing around Thee,', 'Center of unbroken praise.', 'Field and forest, vale and mountain,', 'Flowery meadow, flashing sea,', 'Chanting bird and flowing fountain', 'Call us to rejoice in Thee.'],
      ] },
      { number: 3, title: 'Abide with Me', lyricist: 'Henry F. Lyte', composer: 'William H. Monk', bpm: 88, tune: ABIDE, verses: [
        ['Abide with me; fast falls the eventide;', 'The darkness deepens; Lord, with me abide.', 'When other helpers fail and comforts flee,', 'Help of the helpless, O abide with me.'],
        ["Swift to its close ebbs out life's little day;", "Earth's joys grow dim; its glories pass away;", 'Change and decay in all around I see;', 'O Thou who changest not, abide with me.'],
      ] },
    ],
  },
  {
    id: 'nursery', kind: 'songs', description: 'Nursery songs for the smallest singers',
    songs: [
      { number: 1, title: 'Twinkle, Twinkle, Little Star', lyricist: 'Jane Taylor', composer: 'Traditional', bpm: 104, tune: TWINKLE, verses: [
        ['Twinkle, twinkle, little star,', 'How I wonder what you are!', 'Up above the world so high,', 'Like a diamond in the sky.', 'Twinkle, twinkle, little star,', 'How I wonder what you are!'],
        ['When the blazing sun is gone,', 'When he nothing shines upon,', 'Then you show your little light,', 'Twinkle, twinkle, all the night.', 'Twinkle, twinkle, little star,', 'How I wonder what you are!'],
      ] },
      { number: 2, title: 'Row, Row, Row Your Boat', composer: 'Traditional', bpm: 108, tune: ROW, verses: [
        ['Row, row, row your boat,', 'Gently down the stream.', 'Merrily, merrily, merrily, merrily,', 'Life is but a dream.'],
        ['Row, row, row your boat,', 'Gently down the stream.', 'Merrily, merrily, merrily, merrily,', 'Life is but a dream.'],
      ] },
      { number: 3, title: 'Mary Had a Little Lamb', lyricist: 'Sarah Josepha Hale', composer: 'Traditional', bpm: 116, tune: MARY, verses: [
        ['Mary had a little lamb,', 'Little lamb, little lamb,', 'Mary had a little lamb,', 'Its fleece was white as snow.'],
        ['And everywhere that Mary went,', 'Mary went, Mary went,', 'Everywhere that Mary went,', 'The lamb was sure to go.'],
      ] },
      { number: 4, title: 'London Bridge', composer: 'Traditional', bpm: 116, tune: LONDON, verses: [
        ['London Bridge is falling down,', 'Falling down, falling down,', 'London Bridge is falling down,', 'My fair lady.'],
        ['Build it up with wood and clay,', 'Wood and clay, wood and clay,', 'Build it up with wood and clay,', 'My fair lady.'],
      ] },
      { number: 5, title: 'Are You Sleeping?', composer: 'Traditional', bpm: 112, tune: FRERE, verses: [
        ['Are you sleeping, are you sleeping,', 'Brother John, Brother John?', 'Morning bells are ringing,', 'Morning bells are ringing.', 'Ding, dang, dong. Ding, dang, dong.'],
        ['Frère Jacques, Frère Jacques,', 'Dormez-vous? Dormez-vous?', 'Sonnez les matines!', 'Sonnez les matines!', 'Din, dan, don. Din, dan, don.'],
      ] },
    ],
  },
  {
    id: 'carols', kind: 'songs', description: 'Songs for December',
    songs: [
      { number: 1, title: 'Silent Night', lyricist: 'Joseph Mohr, tr. John F. Young', composer: 'Franz Gruber', bpm: 92, tune: SILENT, verses: [
        ['Silent night, holy night,', 'All is calm, all is bright', 'Round yon virgin mother and child.', 'Holy infant, so tender and mild,', 'Sleep in heavenly peace,', 'Sleep in heavenly peace.'],
        ['Silent night, holy night,', 'Shepherds quake at the sight;', 'Glories stream from heaven afar,', 'Heavenly hosts sing alleluia;', 'Christ the Savior is born,', 'Christ the Savior is born!'],
      ] },
      { number: 2, title: 'Jingle Bells', lyricist: 'James Pierpont', composer: 'James Pierpont', bpm: 176, tune: JINGLE, verses: [
        ['Jingle bells, jingle bells,', 'Jingle all the way!', 'Oh, what fun it is to ride', 'In a one-horse open sleigh!'],
        ['Jingle bells, jingle bells,', 'Jingle all the way!', 'Oh, what fun it is to ride', 'In a one-horse open sleigh!'],
      ] },
      { number: 3, title: 'Deck the Halls', lyricist: 'Thomas Oliphant', composer: 'Traditional Welsh', bpm: 144, tune: DECK, verses: [
        ['Deck the hall with boughs of holly,', 'Fa la la la la, la la la la.', "'Tis the season to be jolly,", 'Fa la la la la, la la la la.', 'Fill the mead cup, drain the barrel,', 'Fa la la, la la la, la la la.', 'Troll the ancient Christmas carol,', 'Fa la la la la, la la la la.'],
      ] },
    ],
  },
];

export const POEMS = [
  { set: 'childhood', file: 'the-swing', title: 'The Swing', author: 'Robert Louis Stevenson', verses: [
    ['How do you like to go up in a swing,', 'Up in the air so blue?', 'Oh, I do think it the pleasantest thing', 'Ever a child can do!'],
    ['Up in the air and over the wall,', 'Till I can see so wide,', 'Rivers and trees and cattle and all', 'Over the countryside—'],
    ['Till I look down on the garden green,', 'Down on the roof so brown—', 'Up in the air I go flying again,', 'Up in the air and down!'],
  ] },
  { set: 'childhood', file: 'bed-in-summer', title: 'Bed in Summer', author: 'Robert Louis Stevenson', verses: [
    ['In winter I get up at night', 'And dress by yellow candle-light.', 'In summer, quite the other way,', 'I have to go to bed by day.'],
    ['I have to go to bed and see', 'The birds still hopping on the tree,', "Or hear the grown-up people's feet", 'Still going past me in the street.'],
    ['And does it not seem hard to you,', 'When all the sky is clear and blue,', 'And I should like so much to play,', 'To have to go to bed by day?'],
  ] },
  { set: 'childhood', file: 'rain', title: 'Rain', author: 'Robert Louis Stevenson', verses: [
    ['The rain is raining all around,', 'It falls on field and tree,', 'It rains on the umbrellas here,', 'And on the ships at sea.'],
  ] },
  { set: 'childhood', file: 'where-go-the-boats', title: 'Where Go the Boats?', author: 'Robert Louis Stevenson', verses: [
    ['Dark brown is the river,', 'Golden is the sand.', 'It flows along for ever,', 'With trees on either hand.'],
    ['Green leaves a-floating,', 'Castles of the foam,', 'Boats of mine a-boating—', 'Where will all come home?'],
    ['On goes the river', 'And out past the mill,', 'Away down the valley,', 'Away down the hill.'],
    ['Away down the river,', 'A hundred miles or more,', 'Other little children', 'Shall bring my boats ashore.'],
  ] },
  { set: 'childhood', file: 'the-owl-and-the-pussy-cat', title: 'The Owl and the Pussy-Cat', author: 'Edward Lear', verses: [
    ['The Owl and the Pussy-cat went to sea', 'In a beautiful pea-green boat,', 'They took some honey, and plenty of money,', 'Wrapped up in a five-pound note.', 'The Owl looked up to the stars above,', 'And sang to a small guitar,', '"O lovely Pussy! O Pussy, my love,', 'What a beautiful Pussy you are,', 'You are,', 'You are!', 'What a beautiful Pussy you are!"'],
  ] },
  { set: 'classics', file: 'who-has-seen-the-wind', title: 'Who Has Seen the Wind?', author: 'Christina Rossetti', verses: [
    ['Who has seen the wind?', 'Neither I nor you:', 'But when the leaves hang trembling,', 'The wind is passing through.'],
    ['Who has seen the wind?', 'Neither you nor I:', 'But when the trees bow down their heads,', 'The wind is passing by.'],
  ] },
  { set: 'classics', file: 'the-tyger', title: 'The Tyger', author: 'William Blake', verses: [
    ['Tyger Tyger, burning bright,', 'In the forests of the night;', 'What immortal hand or eye,', 'Could frame thy fearful symmetry?'],
    ['In what distant deeps or skies,', 'Burnt the fire of thine eyes?', 'On what wings dare he aspire?', 'What the hand, dare seize the fire?'],
    ['When the stars threw down their spears', "And water'd heaven with their tears:", 'Did he smile his work to see?', 'Did he who made the Lamb make thee?'],
  ] },
  { set: 'classics', file: 'daffodils', title: 'I Wandered Lonely as a Cloud', author: 'William Wordsworth', verses: [
    ['I wandered lonely as a cloud', "That floats on high o'er vales and hills,", 'When all at once I saw a crowd,', 'A host, of golden daffodils;', 'Beside the lake, beneath the trees,', 'Fluttering and dancing in the breeze.'],
    ['For oft, when on my couch I lie', 'In vacant or in pensive mood,', 'They flash upon that inward eye', 'Which is the bliss of solitude;', 'And then my heart with pleasure fills,', 'And dances with the daffodils.'],
  ] },
  { set: 'classics', file: 'im-nobody', title: "I'm Nobody! Who are you?", author: 'Emily Dickinson', verses: [
    ["I'm nobody! Who are you?", 'Are you nobody, too?', "Then there's a pair of us — don't tell!", "They'd banish us, you know."],
    ['How dreary to be somebody!', 'How public, like a frog', 'To tell your name the livelong day', 'To an admiring bog!'],
  ] },
  { set: 'classics', file: 'jabberwocky', title: 'Jabberwocky', author: 'Lewis Carroll', verses: [
    ["'Twas brillig, and the slithy toves", 'Did gyre and gimble in the wabe;', 'All mimsy were the borogoves,', 'And the mome raths outgrabe.'],
    ['"Beware the Jabberwock, my son!', 'The jaws that bite, the claws that catch!', 'Beware the Jubjub bird, and shun', 'The frumious Bandersnatch!"'],
    ['"And hast thou slain the Jabberwock?', 'Come to my arms, my beamish boy!', 'O frabjous day! Callooh! Callay!"', 'He chortled in his joy.'],
  ] },
];

/** Longer listening, built from the same tunes: `tunes` play in turn, slowly, `rounds` times. */
export const LONG_TRACKS = [
  { file: 'audio/music-box/01-evening-music-box.wav', title: 'Evening Music Box', album: 'Music Box', rounds: 2, bpm: 72, tunes: [SILENT, ABIDE, TWINKLE] },
  { file: 'audio/music-box/02-kitchen-waltz.wav', title: 'Kitchen Waltz', album: 'Music Box', rounds: 2, bpm: 132, tunes: [AMAZING, ROW, LONDON] },
  { file: 'audio/music-box/03-counting-stairs.wav', title: 'Counting the Stairs', album: 'Music Box', rounds: 2, bpm: 124, tunes: [MARY, FRERE, JOYFUL] },
];
export const WASHES = [
  { file: 'audio/calm/01-rain-on-the-roof.wav', title: 'Rain on the Roof', album: 'Calm Sounds', seconds: 330, swellSeconds: 23, softness: 0.22 },
  { file: 'audio/calm/02-slow-surf.wav', title: 'Slow Surf', album: 'Calm Sounds', seconds: 330, swellSeconds: 11, softness: 0.05 },
];
/** Short sounds for the stream channels' buttons. */
export const CHIMES = [
  { file: 'audio/chimes/doorbell.wav', title: 'Doorbell', bpm: 90, tune: 'E5 C5/2' },
  { file: 'audio/chimes/fanfare.wav', title: 'Small Fanfare', bpm: 200, tune: 'G4 C5 E5 G5/2 E5 G5/3' },
  { file: 'audio/chimes/bedtime.wav', title: 'Bedtime Chime', bpm: 70, tune: 'G5 E5 C5/2' },
];
/** Six-minute picture films made from slow colour, for a TV with nothing else to show. */
export const FILMS = [
  { asset: 'evening-tide.mp4', file: 'video/slow-films/Evening Tide.mp4', title: 'Evening Tide', seconds: 360 },
  { asset: 'green-meadow.mp4', file: 'video/slow-films/Green Meadow.mp4', title: 'Green Meadow', seconds: 360 },
  { asset: 'moonrise.mp4', file: 'video/slow-films/Moonrise.mp4', title: 'Moonrise', seconds: 330 },
];
