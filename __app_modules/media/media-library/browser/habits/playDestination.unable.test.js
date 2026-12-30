import { describe, it, expect } from 'vitest';
import { resolvePlayDestination, unableWords } from './playDestination.js';

// ▶ is never sent to a chosen device that cannot take the thing: it asks, and the list says why.
const speaker = { id: 'speaker-red', type: 'speaker', name: 'Kitchen Speaker', content_control: { provider: 'hub' } };
const tv = { id: 'den-tv', type: 'shield-tv', name: 'Den TV', content_control: { provider: 'ws' } };
const devices = [speaker, tv];

describe('a chosen device that cannot take it', () => {
  it('an aim at a speaker asks for a film, and says why', () => {
    const where = resolvePlayDestination({ aimIds: ['speaker-red'], devices, kind: 'video' });
    expect(where).toMatchObject({ source: 'ask', targetIds: [], unable: [speaker] });
    expect(unableWords(where, 'video')).toBe('Kitchen Speaker can’t show video');
  });
  it('still plays a song there', () => {
    const where = resolvePlayDestination({ aimIds: ['speaker-red'], devices, kind: 'audio' });
    expect(where).toMatchObject({ source: 'aim', targetIds: ['speaker-red'] });
    expect(unableWords(where, 'audio')).toBeNull();
  });
  it('asks when one of two cannot, and names only that one', () => {
    const where = resolvePlayDestination({ aimIds: ['den-tv', 'speaker-red'], devices, kind: 'video' });
    expect(where).toMatchObject({ source: 'ask', targetIds: [] });
    expect(unableWords(where, 'video')).toBe('Kitchen Speaker can’t show video');
  });
  it('believes what a device says it takes', () => {
    const screens = new Map([['fleet:den-tv', { capabilities: { transport: [], load: ['display'], reading: ['turn'] } }]]);
    const where = resolvePlayDestination({ aimIds: ['den-tv'], devices, kind: 'audio', screens });
    expect(unableWords(where, 'audio')).toBe('Den TV can’t play sound');
  });
});
