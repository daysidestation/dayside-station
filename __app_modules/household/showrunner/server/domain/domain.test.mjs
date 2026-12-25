import { describe, expect, it } from 'vitest';
import { nextTrigger, parseShow, showReferences } from './parseShow.mjs';
import { observeItem, sameContent } from './itemEnd.mjs';
import { profileRoles, rolesAllow } from '#shared/contracts/rolePermissions.mjs';

const score = 'files:docs/sheet-music/beginner/jingle-bells.musicxml';
const raw = () => ({
  title: 'Winter show', date: new Date('2026-12-24T00:00:00Z'),
  rooms: {
    piano: { label: 'Piano', device: 'piano-tablet', kind: 'piano' },
    hall: { label: 'Hall', device: 'hall-tv', kind: 'screen', rest: 'art:winter' },
  },
  scenes: [
    { id: 'concert', title: 'Concert', type: 'performers', room: 'piano', performers: [
      { person: 'test-learner', piece: 'Jingle Bells', content: score }, { person: 'test-parent', piece: 'A poem' }] },
    { id: 'songs', title: 'Karaoke', type: 'board', room: 'piano', source: 'plex:1', player: 'karaoke' },
    { id: 'dinner', title: 'Dinner', type: 'ambient', room: 'hall', look: 'art:dinner' },
    { id: 'games', title: 'Games', type: 'game', room: 'hall', open: 'party-games/charades:fhe' },
    { id: 'film', title: 'Film', type: 'feature', room: 'hall', content: 'plex:9', after: 'art:late' },
    { id: 'present', title: 'One present', type: 'ambient', room: 'hall', note: 'Everyone opens one' },
  ],
});
const people = (id) => ({ 'test-learner': { id, name: 'Test Learner' }, 'test-parent': { id, name: 'Test Parent' } })[id] ?? null;
const resolved = () => ({
  items: { [score]: { state: 'found' }, 'plex:9': { state: 'found', title: 'The Film', image: '/film.jpg', duration: 5000 } },
  boards: { 'plex:1': { state: 'found', items: [{ id: 'plex:11', title: 'A song', image: '/a.jpg', duration: 200 }] } },
  looks: {},
});
const parse = (file = raw(), found = resolved(), extra = {}) => parseShow(file, { id: 'winter', people, resolved: found, ...extra });
const scene = (plan, id) => plan.scenes.find((entry) => entry.id === id);

describe('a show file', () => {
  it('becomes triggers for every kind of scene', () => {
    const plan = parse();
    expect(plan.problems).toEqual([]);
    expect(plan.show).toEqual({ id: 'winter', title: 'Winter show', date: '2026-12-24', titleCard: null, background: null });
    expect(scene(plan, 'concert').triggers.map((t) => t.id)).toEqual(['p0.announce', 'p0.open', 'p0.applause', 'p1.announce', 'p1.open', 'p1.applause']);
    expect(scene(plan, 'concert').triggers[4]).toMatchObject({ kind: 'background', label: 'Background', content: null });
    expect(scene(plan, 'concert').triggers[1]).toMatchObject({ kind: 'open', person: { id: 'test-learner', name: 'Test Learner' }, title: 'Jingle Bells', content: score });
    expect(scene(plan, 'songs').triggers).toMatchObject([{ id: 'play.plex:11', kind: 'play', title: 'A song', image: '/a.jpg', duration: 200 }]);
    expect(scene(plan, 'dinner').triggers).toMatchObject([{ id: 'look', content: 'art:dinner' }]);
    expect(scene(plan, 'games').triggers).toMatchObject([{ id: 'start', content: 'party-games/charades:fhe' }]);
    expect(scene(plan, 'film')).toMatchObject({ after: 'art:late', triggers: [{ id: 'play', title: 'The Film', duration: 5000 }] });
    expect(scene(plan, 'present')).toMatchObject({ state: 'ready', triggers: [], note: 'Everyone opens one' });
  });

  it('takes a title card and a background, and rests its TVs on the background', () => {
    const file = { ...raw(), title_card: 'art:opener', background: 'art:village' };
    delete file.rooms.hall.rest;
    const looks = { 'art:opener': { state: 'found', image: '/opener.jpg' }, 'art:village': { state: 'found', image: '/village.jpg' } };
    const plan = parse(file, { ...resolved(), looks });
    expect(plan.show).toMatchObject({ titleCard: { ref: 'art:opener', image: '/opener.jpg' }, background: { ref: 'art:village', image: '/village.jpg' } });
    expect(plan.rooms.hall.rest).toBe('art:village');
    expect(plan.rooms.piano.rest).toBeNull();
    expect(showReferences(file).looks).toEqual(expect.arrayContaining(['art:opener', 'art:village']));
    const lost = parse(file, { ...resolved(), looks: { ...looks, 'art:opener': { state: 'missing' } } });
    expect(lost.show.titleCard).toBeNull();
    expect(lost.problems).toEqual([{ scene: null, trigger: null, message: 'The title card of this show was not found.' }]);
  });

  it('never looks up the black screen, which every home has', () => {
    const file = raw(); file.scenes[2].look = 'art:black';
    expect(showReferences(file).looks).not.toContain('art:black');
    expect(scene(parse(file), 'dinner').triggers[0].problem).toBeNull();
  });

  it('names every reference that has to be looked up', () => {
    expect(showReferences(raw())).toEqual({ boards: ['plex:1'], items: [score, 'plex:9'], looks: ['art:winter', 'art:dinner', 'art:late'] });
    expect(showReferences('words')).toEqual({ boards: [], items: [], looks: [] });
  });

  it('turns off a trigger with a reason and leaves the rest working', () => {
    const file = raw();
    file.scenes[0].performers[1].person = 'nobody';
    const plan = parse(file, { ...resolved(), items: { [score]: { state: 'missing' }, 'plex:9': { state: 'missing' } } });
    const concert = scene(plan, 'concert');
    expect(concert.state).toBe('ready');
    expect(concert.triggers.map((t) => Boolean(t.problem))).toEqual([false, true, false, true, true, true]);
    expect(plan.problems).toEqual([
      { scene: 'concert', trigger: 'p0.open', message: 'The music for Jingle Bells was not found.' },
      { scene: 'concert', trigger: 'p1.announce', message: '“nobody” is not a person in this home.' },
      { scene: 'film', trigger: 'play', message: 'This film was not found.' },
    ]);
  });

  it('does not call content missing when the check has no answer yet', () => {
    const plan = parse(raw(), {});
    expect(plan.problems).toEqual([{ scene: 'songs', trigger: null, message: 'The songs are still loading.' }]);
  });

  it('a look that is not there is no look for the scene', () => {
    expect(scene(parse(raw(), { ...resolved(), looks: { 'art:dinner': { state: 'missing' } } }), 'dinner').look).toBeNull();
  });

  it('puts an ambient scene in several rooms, one with the sound, and a game in one TV only', () => {
    const file = raw();
    Object.assign(file.scenes[2], { room: undefined, rooms: ['piano', 'hall'], sound: 'hall' });
    file.scenes[3].rooms = ['hall', 'piano'];
    const plan = parse(file);
    expect(scene(plan, 'dinner')).toMatchObject({ state: 'ready', room: 'hall', rooms: ['piano', 'hall'], roomChoices: ['piano', 'hall'] });
    expect(scene(plan, 'games')).toMatchObject({ state: 'broken', roomChoices: ['hall'] });
    delete file.scenes[2].sound;
    expect(scene(parse(file), 'dinner').room).toBe('piano');
    file.scenes[2].sound = 'attic';
    expect(parse(file).problems).toContainEqual(expect.objectContaining({ scene: 'dinner', message: expect.stringContaining('attic') }));
    const moved = parse(file, resolved(), { chosen: { dinner: ['hall'] } });
    expect(scene(moved, 'dinner')).toMatchObject({ room: 'hall', rooms: ['hall'] });
    expect(moved.problems.filter((p) => p.scene === 'dinner')).toEqual([]);
  });

  it('says so when a board is empty', () => {
    expect(parse(raw(), { ...resolved(), boards: { 'plex:1': { state: 'found', items: [] } } }).problems)
      .toEqual([{ scene: 'songs', trigger: null, message: 'No songs were found.' }]);
  });

  it('keeps a bad scene in the list, marked broken', () => {
    const file = raw();
    file.scenes[1].room = 'attic';
    file.scenes[3].type = 'juggling';
    file.scenes[4].room = 'piano';
    file.scenes.push('words');
    const plan = parse(file);
    expect(plan.scenes.map((s) => s.state)).toEqual(['ready', 'broken', 'ready', 'broken', 'broken', 'ready', 'broken']);
    expect(scene(plan, 'songs').triggers[0].problem).toMatch('attic');
  });

  it('reports bad rooms and a bad resting look for the whole show', () => {
    const file = raw();
    file.rooms.attic = { label: 'Attic' };
    const plan = parse(file, { ...resolved(), looks: { 'art:winter': { state: 'missing' }, 'art:late': { state: 'missing' } } }, { deviceKnown: (id) => id !== 'piano-tablet' });
    expect(plan.rooms.hall.rest).toBeNull();
    expect(scene(plan, 'dinner').look).toBe('art:dinner');
    expect(scene(plan, 'film').after).toBeNull();
    expect(plan.problems.filter((p) => !p.scene)).toHaveLength(3);
    expect(scene(plan, 'concert').state).toBe('broken');
  });

  it.each([null, 'words', ['a'], 7])('gives one problem for a file that is not a show (%j)', (file) => {
    expect(parse(file)).toMatchObject({ show: { id: 'winter', title: 'winter' }, scenes: [], problems: [{ scene: null, trigger: null }] });
  });

  it('knows what comes next, and leaves boards and looks to the hand', () => {
    const plan = parse();
    const done = new Set(['p0.announce']);
    expect(nextTrigger(scene(plan, 'concert'), (id) => done.has(id))).toBe('p0.open');
    expect(nextTrigger(scene(plan, 'songs'), () => false)).toBeNull();
    expect(nextTrigger(scene(plan, 'dinner'), () => false)).toBeNull();
    expect(nextTrigger(scene(plan, 'film'), () => true)).toBeNull();
  });
});

describe('the end of an item', () => {
  const at = (watch, state, content, now, online = true) => observeItem(watch, { online, state, content }, now);
  it('needs the item seen playing first, then three seconds of being over', () => {
    let step = at({ content: 'plex:9' }, 'idle', null, 0);
    expect(at(step.watch, 'idle', null, 9000).outcome).toBeNull();
    step = at(step.watch, 'playing', 'plex:9', 10_000);
    step = at(step.watch, 'idle', null, 11_000);
    expect(step.outcome).toBeNull();
    expect(at(step.watch, 'idle', null, 13_999).outcome).toBeNull();
    expect(at(step.watch, 'idle', null, 14_000).outcome).toBe('ended');
  });
  it.each(['buffering', 'stalled', 'loading', 'paused'])('is not over while %s', (state) => {
    const step = at({ content: 'plex:9', seen: true }, state, 'plex:9', 0);
    expect(at(step.watch, state, 'plex:9', 60_000).outcome).toBeNull();
  });
  it.each([['ready', 'plex:9'], ['idle', 'plex:9']])('is over when the screen says %s with the item still set', (state, content) => {
    const step = at({ content: 'plex:9', seen: true }, state, content, 0);
    expect(step.outcome).toBeNull();
    expect(at(step.watch, state, content, 3000).outcome).toBe('ended');
    expect(at({ content: 'plex:9' }, state, content, 9000).outcome).toBeNull();
  });
  it('is not over because the screen went away, and the count starts again', () => {
    let step = at({ content: 'plex:9', seen: true }, 'stopped', 'plex:9', 0);
    step = at(step.watch, 'stopped', 'plex:9', 60_000, false);
    expect(step.outcome).toBeNull();
    expect(at(step.watch, 'stopped', 'plex:9', 61_000).outcome).toBeNull();
  });
  it('notices something else playing', () => {
    const step = at({ content: 'plex:9', seen: true }, 'playing', 'plex:8', 0);
    expect(at(step.watch, 'playing', 'plex:8', 3000).outcome).toBe('other');
  });
  it('compares ids with and without their source', () => {
    expect(sameContent('plex:9', '9')).toBe(true);
    expect(sameContent('plex:9', 'files:9')).toBe(false);
  });
});

it('the owner, an admin or a parent may run a show', () => {
  const canRun = (profile) => rolesAllow(profileRoles(profile), 'shows.run');
  expect([{ type: 'owner' }, { roles: ['admin'] }, { roles: ['parent'] }, { role: 'guardian' }].every(canRun)).toBe(true);
  expect([null, {}, { roles: ['sysadmin'] }, { roles: ['child'] }, { type: 'family_member' }].some(canRun)).toBe(false);
});
