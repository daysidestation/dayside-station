import { describe, expect, it } from 'vitest';
import { companionView, createCompanionTracker, readActivity } from './companionView.js';

const config = { default: 'off', libraries: { Songs: 'show', Books: 'show', Films: 'mirror' }, activities: { piano: 'show' } };
const see = (activity, more) => companionView({ lead: 'other', activity, config, ...more });

describe('companionView', () => {
  it('is its own page while in charge, or with nothing on', () => {
    expect(companionView({ lead: 'self', activity: { library: 'Songs' }, config })).toBe('own');
    expect(see(null)).toBe('own');
  });
  it('is off with no config, an unlisted library, an unknown word, and the word YAML reads as false', () => {
    expect(companionView({ lead: 'other', activity: { library: 'Songs' } })).toBe('off');
    expect(companionView({ lead: 'other', activity: { library: 'Songs' }, config: null })).toBe('off');
    expect(see({ library: 'Else' })).toBe('off');
    for (const value of ['karaoke', 'up-next', false, true, 3]) expect(companionView({ lead: 'other', activity: { library: 'A' }, config: { default: 'mirror', libraries: { A: value } } })).toBe('off');
    expect(companionView({ lead: 'other', activity: { library: 'A' }, config: { default: false } })).toBe('off');
  });
  it('goes by the library, and by the activity only when there is none', () => {
    expect(see({ library: 'Songs', name: 'piano' })).toBe('next');
    expect(see({ library: 'Films' })).toBe('mirror');
    expect(see({ name: 'piano' }, { hasDocument: true })).toBe('follow');
    expect(see({ name: 'camera' })).toBe('off');
  });
  it('follows a document, else what is being played, else says what is next', () => {
    expect(see({ library: 'Books' }, { hasDocument: true, hasLive: true })).toBe('follow');
    expect(see({ name: 'piano' }, { hasLive: true })).toBe('live');
    expect(see({ library: 'Books' })).toBe('next');
  });
  it('gives a dark screen back after a pause of 30 s, and only a dark one', () => {
    expect(see({ library: 'Else', state: 'paused' }, { pausedForMs: 29_999 })).toBe('off');
    expect(see({ library: 'Else', state: 'paused' }, { pausedForMs: 30_000 })).toBe('own');
    expect(see({ library: 'Else', state: 'playing' }, { pausedForMs: 30_000 })).toBe('off');
    expect(see({ library: 'Films', state: 'paused' }, { pausedForMs: 90_000 })).toBe('mirror');
  });
});

describe('readActivity', () => {
  it('reads the library of what plays, the owner of anything else and the app that is open', () => {
    const item = { contentId: 'x:1', title: 'T', library: 'Songs' };
    expect(readActivity({ id: 'm', schema: 'media.playback', version: 1, payload: { state: 'playing', currentItem: item } }))
      .toMatchObject({ library: 'Songs', state: 'playing', item });
    expect(readActivity({ id: 'p', schema: 'piano.practice', version: 1, payload: {}, progress: [{ key: 'measure', contentId: 'a', current: 1 }] }))
      .toMatchObject({ name: 'piano', progress: { contentId: 'a' } });
    expect(readActivity({ id: 'a', schema: 'app.running', version: 1, payload: { appId: 'piano' } })).toMatchObject({ name: 'piano' });
  });
  it('names each activity by its kind, for the household to choose by', () => {
    const name = schema => readActivity({ id: 'x', schema, version: 1, label: 'L', payload: {} }).name;
    expect(['reading.session', 'media.slideshow', 'game.session', 'piano.studio', 'art.display'].map(name)).toEqual(['reading', 'slideshow', 'game', 'piano', 'art']);
  });
  it('the bare screen, no report and an empty player are nothing', () => {
    expect(readActivity({ id: 'a', schema: 'app.running', version: 1, payload: { appId: 'screen' } })).toBeNull();
    expect(readActivity(undefined)).toBeNull();
    expect(readActivity({ id: 'm', schema: 'media.playback', version: 1, payload: { currentItem: null } })).toBeNull();
  });
});

describe('createCompanionTracker', () => {
  const song = { id: 'm', library: 'Songs', state: 'playing', item: { contentId: 'x:1' } };
  const film = state => ({ id: 'f', library: 'Else', state, item: { contentId: 'x:2' } });
  const at = (track, now, activity, more) => track({ now, lead: false, config, frame: { activity, seenAt: now }, ...more }).view;

  it('keeps its view for 10 s of empty reports', () => {
    const track = createCompanionTracker();
    expect(at(track, 0, song)).toBe('next');
    expect(at(track, 1000, null)).toBe('next');
    expect(at(track, 10_999, null)).toBe('next');
    expect(at(track, 11_000, null)).toBe('own');
    expect(at(track, 12_000, null)).toBe('own');
  });
  it('lets go of a closed document at once, and not of one that is only drawn again', () => {
    const track = createCompanionTracker();
    const book = { id: 'r', name: 'reading', payload: {}, progress: null };
    const more = { config: { ...config, activities: { reading: 'show' } } };
    expect(at(track, 0, book, more)).toBe('next');
    expect(at(track, 1000, null, more)).toBe('next');
    expect(at(track, 1500, book, more)).toBe('next');
    expect(at(track, 2000, null, more)).toBe('next');
    expect(at(track, 3500, null, more)).toBe('own');
  });
  it('a new item inside the hold starts the hold afresh', () => {
    const track = createCompanionTracker();
    at(track, 0, song); at(track, 1000, null); at(track, 7000, song);
    expect(at(track, 8000, null)).toBe('next');
    expect(at(track, 17_000, null)).toBe('next');
  });
  it('is its own page, never dark, when the report is over 15 s old or never came', () => {
    const track = createCompanionTracker();
    const frame = { activity: film('playing'), seenAt: 0 };
    expect(track({ now: 15_000, lead: false, config, frame }).view).toBe('off');
    expect(track({ now: 15_001, lead: false, config, frame }).view).toBe('own');
    expect(createCompanionTracker()({ now: 0, lead: false, config, frame: null }).view).toBe('own');
  });
  it('counts a pause per item, from when it was first seen', () => {
    const track = createCompanionTracker();
    expect(at(track, 0, film('paused'))).toBe('off');
    expect(at(track, 29_000, film('paused'))).toBe('off');
    expect(at(track, 30_000, film('paused'))).toBe('own');
    expect(at(track, 31_000, film('playing'))).toBe('off');
    expect(at(track, 32_000, film('paused'))).toBe('off');
  });
  it('is its own page at once when it is put in charge', () => {
    const track = createCompanionTracker();
    at(track, 0, song);
    expect(at(track, 1, song, { lead: true })).toBe('own');
    expect(at(track, 2, null)).toBe('own');
  });
});
