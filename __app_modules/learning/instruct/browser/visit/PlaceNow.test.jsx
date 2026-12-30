import { describe, expect, it } from 'vitest';
import { placeNow } from './PlaceNow.jsx';

const ready = (activity, extra = {}) => ({ status: 'ready', summary: { status: { reachable: true }, activities: activity ? [{ id: 'a', version: 1, primary: true, ...activity }] : [], ...extra } });

describe('what a place shows before anyone calls', () => {
  it('names the video, where it is from and how far it is', () => {
    const now = placeNow(ready({ schema: 'media.playback', label: 'Video', payload: { state: 'playing', currentItem: { title: 'Lesson 3', album: 'Unit 2', thumbnail: '/t.jpg' } },
      progress: [{ key: 'playback', kind: 'elapsed', unit: 'seconds', direction: 'up', current: 60, total: 300, rate: 1, advancing: true }] }), 90);
    expect(now).toEqual({ on: true, title: 'Lesson 3', from: 'Unit 2', line: 'playing · 1:30 of 5:00', picture: '/t.jpg' });
  });
  it('names the piece at the piano, the game, and the part of the app that is open', () => {
    expect(placeNow(ready({ schema: 'piano.practice', label: 'Piano practice', payload: { instrument: 'Piano', exercise: 'Ode to Joy', performing: false } }))).toMatchObject({ on: true, title: 'Piano · Ode to Joy' });
    expect(placeNow(ready({ schema: 'game.session', label: 'Game', payload: { gameId: 'chess', title: 'Chess', phase: 'playing' } }))).toMatchObject({ on: true, title: 'Chess' });
    expect(placeNow(ready({ schema: 'app.running', label: 'Piano', payload: { appId: 'piano', mode: 'videos' } }))).toEqual({ on: true, title: 'Piano · Videos' });
    expect(placeNow(ready({ schema: 'app.running', label: 'Piano', payload: { appId: 'piano', mode: 'menu' } }))).toEqual({ on: false, title: 'Piano · nothing open' });
  });
  it('says off, nothing open and not known apart', () => {
    expect(placeNow({ status: 'loading', summary: null }).title).toBeNull();
    expect(placeNow({ status: 'unavailable', summary: null }).title).toBe('Not known');
    expect(placeNow(ready(null, { contactOnly: true })).title).toBe('Not known');
    expect(placeNow(ready(null, { status: { reachable: false } })).title).toBe('Off');
    expect(placeNow(ready(null)).title).toBe('Nothing open');
    expect(placeNow(ready({ schema: 'app.running', label: 'office', payload: { appId: 'screen', mode: 'office' } })).title).toBe('Nothing open');
  });
});
