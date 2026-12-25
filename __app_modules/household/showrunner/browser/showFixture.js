/** Sample shows for the tests and the screenshot page. No household data. */
const trigger = (id, kind, label, extra = {}) => ({
  id, kind, label, title: '', person: null, image: null, duration: null, doneAt: null, problem: null, ...extra,
});
const PEOPLE = [['sam', 'Sam', 'Jingle Bells'], ['robin', 'Robin', 'Silent Night'], ['alex', 'Alex', 'O Holy Night'], ['jo', 'Jo', 'Carol of the Bells']];
const SONGS = ['All I Want for Christmas', 'Angels We Have Heard on High', 'Away in a Manger', 'Blue Christmas', 'Carol of the Bells',
  'Deck the Halls', 'Do You Hear What I Hear?', 'Feliz Navidad', 'The First Noel', 'Frosty the Snowman', 'Go Tell It on the Mountain',
  'God Rest Ye Merry, Gentlemen', 'Good King Wenceslas', 'Hark! The Herald Angels Sing', 'Have Yourself a Merry Little Christmas',
  'Here Comes Santa Claus', 'A Holly Jolly Christmas', 'I Saw Three Ships', 'It Came Upon the Midnight Clear', 'Jingle Bell Rock',
  'Jingle Bells', 'Joy to the World', 'Last Christmas', 'Let It Snow', 'Little Drummer Boy', 'O Christmas Tree',
  'O Come, All Ye Faithful', 'O Holy Night', 'O Little Town of Bethlehem', 'Rudolph the Red-Nosed Reindeer', 'Silent Night',
  'Silver Bells', 'Sleigh Ride', 'We Wish You a Merry Christmas', 'What Child Is This?', 'Winter Wonderland'];

export const KARAOKE_CLOSED = 'Karaoke is closed until schoolwork is done. We asked for approval. Approve it on your phone, then tap the song again.';

export function sampleLive(change = {}) {
  const at = '2026-12-24T18:00:00-08:00';
  return {
    show: { id: 'sample', title: 'Christmas Eve', date: '2026-12-24', hasTitleCard: true },
    problems: [], revision: 1, sceneId: 'concert', inFlight: [],
    scenes: [
      { id: 'concert', title: 'Concert', type: 'performers', room: 'piano', rooms: ['piano'], roomChoices: ['piano'], music: false, note: null, state: 'ready', next: 'p1.announce',
        triggers: PEOPLE.flatMap(([id, name, piece], index) => {
          const base = { person: { id, name }, title: piece, doneAt: index === 0 ? at : null };
          return [trigger(`p${index}.announce`, 'announce', 'Announce', base), trigger(`p${index}.open`, 'open', 'Open music', base),
            trigger(`p${index}.applause`, 'applause', 'Applause', base)];
        }) },
      { id: 'karaoke', title: 'Karaoke', type: 'board', room: 'piano', rooms: ['piano'], roomChoices: ['piano'], music: false, note: null, state: 'ready', next: null,
        triggers: SONGS.map((title, index) => trigger(`play.sample:${index}`, 'play', 'Play', {
          title, duration: 140 + index * 7, doneAt: [0, 3, 6].includes(index) ? at : null, image: `/art/${index}.svg`,
        })) },
      { id: 'present', title: 'Open one present', type: 'ambient', room: 'living', rooms: ['living'], roomChoices: ['piano', 'living'], music: true, note: 'Everyone opens one present, youngest first', state: 'ready', next: null,
        triggers: [trigger('look', 'look', 'Show', { title: 'Snowy village', image: '/art/look.svg' })] },
      { id: 'games', title: 'Party games', type: 'game', room: 'living', rooms: ['living'], roomChoices: ['living'], music: false, note: null, state: 'ready', next: 'start',
        triggers: [trigger('start', 'start', 'Start', { title: 'Charades' })] },
      { id: 'film', title: 'Film', type: 'feature', room: 'living', rooms: ['living'], roomChoices: ['living'], music: false, note: null, state: 'ready', next: 'play',
        triggers: [trigger('play', 'play', 'Play', { title: 'The Winter Train', duration: 5160, image: '/art/poster.svg' })] },
    ],
    rooms: {
      piano: { label: 'Piano', kind: 'piano', online: true, message: null, volume: null, now: null, media: null, game: null },
      living: { label: 'Living room', kind: 'screen', online: true, message: null, volume: 35, now: null, media: null, game: null },
    },
    ...change,
  };
}

/** The sample with one thing on in a room. */
export function withNow(room, now, change = {}) {
  const live = sampleLive(change);
  live.rooms[room].now = { since: '2026-12-24T18:30:00-08:00', status: 'on', ...now };
  return live;
}
