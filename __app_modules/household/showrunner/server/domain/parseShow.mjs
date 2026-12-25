/**
 * Turns a hand-written show file into rooms, scenes and triggers, with a plain
 * sentence for everything in it that cannot work. Pure: people and content are
 * looked up beforehand and passed in.
 */
const ROOM_KINDS = ['piano', 'screen'];
const ROOM_KIND_FOR = { performers: 'piano', game: 'screen', feature: 'screen' };
const SCENE_TYPES = ['performers', 'board', 'ambient', 'game', 'feature'];

const isMapping = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
/** A plain black screen: every home has it, so it is never looked up. */
export const BLACK = 'art:black';

const text = (value) => (typeof value === 'string' || typeof value === 'number') && String(value).trim() ? String(value).trim() : null;
const list = (value) => (Array.isArray(value) ? value : []);
const isLook = (ref) => typeof ref === 'string' && ref.startsWith('art:') && ref.length > 4;

/** YAML may read an unquoted date as a Date; the page wants YYYY-MM-DD. */
function dateOf(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  return text(value);
}

/** Every pointer in a show file, so the caller can look them up before parsing. */
export function showReferences(raw) {
  const boards = new Set(), items = new Set(), looks = new Set();
  const add = (set, value) => { if (text(value)) set.add(text(value)); };
  if (!isMapping(raw)) return { boards: [], items: [], looks: [] };
  add(looks, raw.title_card); add(looks, raw.background);
  for (const room of Object.values(isMapping(raw.rooms) ? raw.rooms : {})) add(looks, room?.rest);
  for (const scene of list(raw.scenes)) {
    if (!isMapping(scene)) continue;
    if (scene.type === 'board') add(boards, scene.source);
    if (scene.type === 'feature') { add(items, scene.content); add(looks, scene.after); }
    if (scene.type === 'ambient') add(looks, scene.look);
    if (scene.type === 'performers') for (const performer of list(scene.performers)) add(items, performer?.content);
  }
  return { boards: [...boards], items: [...items], looks: [...looks].filter((ref) => isLook(ref) && ref !== BLACK) };
}

/**
 * @param {unknown} raw the parsed YAML
 * @param {object} context
 * @param {string} context.id
 * @param {(userId: string) => { id: string, name: string } | null} context.people
 * @param {(deviceId: string) => boolean} [context.deviceKnown]
 * @param {{ items?: object, boards?: object, looks?: object }} [context.resolved] keyed by reference. Items and looks:
 *   `{ state: 'found'|'missing', title, image, duration }`; boards: `{ state: 'found'|'loading', items }`. A reference
 *   that is not there was not answered in time: that is not a problem.
 * @param {Record<string, string[]>} [context.chosen] the rooms the operator picked for a scene, instead of the file's
 */
export function parseShow(raw, { id, people, deviceKnown = () => true, resolved = {}, chosen = {} }) {
  const problems = [];
  const report = (scene, trigger, message) => { problems.push({ scene, trigger, message }); return message; };
  if (!isMapping(raw)) {
    report(null, null, 'The show file is empty or is not laid out as a show.');
    return { show: { id, title: id, date: null, titleCard: null, background: null }, rooms: {}, scenes: [], problems };
  }
  const items = resolved.items ?? {}, boards = resolved.boards ?? {}, looks = resolved.looks ?? {};

  const card = (value, name) => {
    const ref = text(value);
    if (!ref) return null;
    if (!isLook(ref) || looks[ref]?.state === 'missing') { report(null, null, `The ${name} of this show was not found.`); return null; }
    return { ref, image: looks[ref]?.image ?? null, music: looks[ref]?.music ?? null };
  };
  const titleCard = card(raw.title_card, 'title card'), background = card(raw.background, 'background');

  const rooms = {};
  for (const [roomId, room] of Object.entries(isMapping(raw.rooms) ? raw.rooms : {})) {
    const label = text(room?.label) ?? roomId;
    const device = text(room?.device);
    if (!device || !ROOM_KINDS.includes(room?.kind)) {
      report(null, null, `The room “${label}” needs a device, and a kind of piano or screen.`);
      continue;
    }
    if (!deviceKnown(device)) { report(null, null, `The room “${label}” names a device this home does not have.`); continue; }
    let rest = text(room.rest);
    if (rest && room.kind === 'screen' && (!isLook(rest) || looks[rest]?.state === 'missing')) {
      report(null, null, `The resting look for “${label}” was not found.`);
      rest = null;
    }
    rooms[roomId] = { id: roomId, label, device, kind: room.kind, rest: room.kind === 'screen' ? rest ?? background?.ref ?? null : null };
  }

  const used = new Set();
  const scenes = list(raw.scenes).map((entry, index) => {
    const source = isMapping(entry) ? entry : {};
    let sceneId = text(source.id) ?? `scene-${index + 1}`;
    const repeated = used.has(sceneId);
    if (repeated) sceneId = `${sceneId}-${index + 1}`;
    used.add(sceneId);
    const type = text(source.type);
    // `room` is the one with the sound, and the one Pause and the volume act on. `rooms` are all of them.
    const listed = [...new Set((chosen[sceneId] ?? (list(source.rooms).length ? list(source.rooms) : [source.room])).map(text).filter(Boolean))];
    // Rooms picked by hand come with the one for the sound first.
    const sound = chosen[sceneId] ? listed[0] : text(source.sound);
    const scene = {
      id: sceneId, title: text(source.title) ?? sceneId, type: type ?? 'unknown', room: listed.includes(sound) ? sound : listed[0] ?? null,
      rooms: listed, roomChoices: [], note: text(source.note),
      state: 'ready', triggers: [], look: null, picture: null, after: null, player: text(source.player),
    };
    const broken = [];
    const breaks = (message) => { broken.push(report(sceneId, null, message)); };
    if (!isMapping(entry)) breaks('This scene is not laid out as a scene.');
    else if (!SCENE_TYPES.includes(type)) breaks(type ? `“${type}” is not a kind of scene.` : 'This scene has no type.');
    if (repeated) report(sceneId, null, 'Two scenes have the same id.');

    const missing = listed.find((roomId) => !rooms[roomId]);
    if (missing) breaks(`The room “${missing}” is not set up in this show.`);
    if (sound && !listed.includes(sound)) report(sceneId, null, `The sound of this scene is set to “${sound}”, which is not one of its rooms.`);
    if (listed.length > 1 && type !== 'ambient') breaks('Only an ambient scene can be in more than one room.');
    if (type !== 'ambient' || text(source.look) || listed.length) {
      scene.roomChoices = Object.keys(rooms).filter((roomId) => !ROOM_KIND_FOR[type] || rooms[roomId].kind === ROOM_KIND_FOR[type]);
    }
    const needsScreen = type !== 'ambient' || text(source.look);
    if (!scene.room && !broken.length && needsScreen) breaks('This scene has no room.');
    if (ROOM_KIND_FOR[type] && listed.some((roomId) => rooms[roomId] && rooms[roomId].kind !== ROOM_KIND_FOR[type])) {
      breaks(ROOM_KIND_FOR[type] === 'piano' ? 'This kind of scene needs a piano room.' : 'This kind of scene needs a room with a TV.');
    }

    const trigger = (fields, problem = null) => {
      const made = { person: null, image: null, duration: null, title: null, content: null, ...fields, problem: null };
      if (broken.length) [made.problem] = broken;
      else if (problem) made.problem = report(sceneId, made.id, problem);
      scene.triggers.push(made);
    };

    if (type === 'performers') {
      const performers = list(source.performers);
      if (!performers.length && !broken.length) breaks('This scene has no performers.');
      performers.forEach((performer, n) => {
        const userId = text(performer?.person);
        const person = userId ? people(userId) : null;
        const unknown = person ? null : (userId ? `“${userId}” is not a person in this home.` : 'This performer has no person.');
        const piece = text(performer?.piece);
        const common = { person: person ? { id: person.id, name: person.name } : null, title: piece, piece };
        // Said once per performer in the list of problems; each of the buttons is off.
        trigger({ ...common, id: `p${n}.announce`, kind: 'announce', label: 'Announce' }, unknown);
        const later = (fields, problem = null) => {
          trigger({ ...common, ...fields }, unknown ? null : problem);
          if (unknown && !broken.length) scene.triggers.at(-1).problem = unknown;
        };
        const content = text(performer?.content);
        if (content) {
          later({ id: `p${n}.open`, kind: 'open', label: 'Open music', content },
            items[content]?.state === 'missing' ? `The music for ${piece ?? 'this performer'} was not found.` : null);
        } else later({ id: `p${n}.open`, kind: 'background', label: 'Background' });
        later({ id: `p${n}.applause`, kind: 'applause', label: 'Applause' });
      });
    }

    if (type === 'board') {
      const container = text(source.source);
      const board = container ? boards[container] : null;
      if (!container) { if (!broken.length) breaks('This board has no source.'); }
      else if (board?.state === 'found' && board.items.length) {
        for (const item of board.items) {
          trigger({ id: `play.${item.id}`, kind: 'play', label: item.title ?? item.id, title: item.title ?? item.id,
            image: item.image ?? null, duration: item.duration ?? null, content: item.id });
        }
      } else if (board?.state === 'found') report(sceneId, null, 'No songs were found.');
      else report(sceneId, null, 'The songs are still loading.');
      scene.source = container;
    }

    if (type === 'ambient' && text(source.look)) {
      const look = text(source.look);
      const known = looks[look];
      trigger({ id: 'look', kind: 'look', label: 'Show', title: known?.title ?? scene.title, image: known?.image ?? null, content: look },
        !isLook(look) || known?.state === 'missing' ? 'This look was not found.' : null);
      if (!scene.triggers.at(-1).problem) {
        scene.look = look;
        scene.picture = { ref: look, image: known?.image ?? null, music: known?.music ?? null, known: Boolean(known) || look === BLACK };
      }
    }

    if (type === 'game') {
      const open = text(source.open);
      trigger({ id: 'start', kind: 'start', label: 'Start game', title: scene.title, content: open }, open ? null : 'This scene does not say which game to open.');
    }

    if (type === 'feature') {
      const content = text(source.content);
      const known = content ? items[content] : null;
      trigger({ id: 'play', kind: 'play', label: 'Play', title: known?.title ?? scene.title, image: known?.image ?? null, duration: known?.duration ?? null, content },
        !content ? 'This scene does not say what to play.' : known?.state === 'missing' ? 'This film was not found.' : null);
      const after = text(source.after);
      if (after && (!isLook(after) || looks[after]?.state === 'missing')) report(sceneId, null, 'The look for after the film was not found. The resting look goes up instead.');
      else scene.after = after;
    }

    if (broken.length) scene.state = 'broken';
    return scene;
  });
  if (!scenes.length) report(null, null, 'This show has no scenes.');
  return { show: { id, title: text(raw.title) ?? id, date: dateOf(raw.date), titleCard, background }, rooms, scenes, problems };
}

/** The first trigger without a done mark. A board and a look are picked by hand. */
export function nextTrigger(scene, isDone) {
  if (scene.type === 'board' || scene.type === 'ambient') return null;
  return scene.triggers.find((trigger) => !trigger.problem && !isDone(trigger.id))?.id ?? null;
}
