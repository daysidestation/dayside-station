import { describe, it, expect } from 'vitest';
import { ballLinkView, BRIDGE_SILENT_MS } from './reflexBallLink.mjs';

const T = Date.parse('2026-12-18T16:00:00Z');
const status = (devices, extra = {}) => ({ at: T, configPending: false, devices, ...extra });

describe('ballLinkView', () => {
  it('no status ever (an older bridge): falls back to the ball\'s own link event', () => {
    expect(ballLinkView({ ballId: 'ball', status: null, ballEvent: 'connected', now: T })).toMatchObject({ tone: 'ready', text: 'The ball is ready.' });
    expect(ballLinkView({ ballId: 'ball', status: null, ballEvent: 'unknown', now: T })).toMatchObject({ tone: 'asleep' });
  });
  it('connected and scanning are the two good states', () => {
    expect(ballLinkView({ ballId: 'ball', status: status([{ equipmentId: 'ball', state: 'connected' }]), now: T }).text).toBe('The ball is ready.');
    expect(ballLinkView({ ballId: 'ball', status: status([{ equipmentId: 'ball', state: 'scanning' }]), now: T }).text).toBe('The ball is asleep: a punch wakes it.');
  });
  it('the 2026-12-18 failure: the bridge is up but not watching the ball', () => {
    const v = ballLinkView({ ballId: 'ball', status: status([{ equipmentId: 'rope', state: 'scanning' }], { configPending: true }), now: T });
    expect(v).toMatchObject({ tone: 'fault', cause: 'not-watched', text: 'The garage bridge isn\'t watching the ball.' });
    expect(ballLinkView({ ballId: 'ball', status: status([{ equipmentId: 'ball', state: 'not-watched' }]), now: T }).cause).toBe('not-watched');
  });
  it('stuck or restarting monitors are a fault with their own cause', () => {
    expect(ballLinkView({ ballId: 'ball', status: status([{ equipmentId: 'ball', state: 'stuck' }]), now: T })).toMatchObject({ tone: 'fault', cause: 'stuck', text: 'The ball\'s link is stuck. It restarts by itself.' });
    expect(ballLinkView({ ballId: 'ball', status: status([{ equipmentId: 'ball', state: 'restarting' }]), now: T }).cause).toBe('restarting');
  });
  it('no status for 20 s means the bridge went quiet', () => {
    const v = ballLinkView({ ballId: 'ball', status: status([{ equipmentId: 'ball', state: 'connected' }]), now: T + BRIDGE_SILENT_MS + 1 });
    expect(v).toMatchObject({ tone: 'fault', cause: 'bridge-silent', text: 'No word from the garage bridge.' });
  });
  it('a punch is proof enough: a fresh punch reads as ready whatever the status says', () => {
    expect(ballLinkView({ ballId: 'ball', status: status([{ equipmentId: 'ball', state: 'scanning' }]), ballEvent: 'connected', lastPunchAt: T - 1000, now: T }).tone).toBe('ready');
    expect(ballLinkView({ ballId: 'ball', status: status([{ equipmentId: 'ball', state: 'stuck' }]), lastPunchAt: T - 1000, now: T }).tone).toBe('ready');
  });
  it('no ball set up for this screen is its own fault, status or not', () => {
    expect(ballLinkView({ ballId: null, status: status([{ equipmentId: 'rope', state: 'scanning' }]), now: T })).toMatchObject({ tone: 'fault', cause: 'no-ball', text: 'No ball is set up for this screen.' });
    expect(ballLinkView({ ballId: null, status: null, now: T })).toMatchObject({ tone: 'fault', cause: 'no-ball' });
  });
  it('a numeric equipment id matches its string form', () => {
    expect(ballLinkView({ ballId: '7', status: status([{ equipmentId: 7, state: 'connected' }]), now: T }).tone).toBe('ready');
  });
});
