import { describe, it, expect } from 'vitest';
import { interpretCastCommand, FITNESS_CAST_CAPABILITIES } from './useFitnessCastReceiver.js';
import { normalizeCapabilities } from '@shared-contracts/media/capabilities.mjs';
import { TRANSPORT_ACTIONS, QUEUE_OPS, CONFIG_SETTINGS, INPUT_ACTIONS } from '@shared-contracts/media/commands.mjs';

const cmd = (params, extra = {}) => ({ type: 'command', targetDevice: 'garage-tv', command: 'queue', commandId: 'c1', params, ...extra });

describe('interpretCastCommand', () => {
  it('plays a Plex play-now for this device', () => {
    expect(interpretCastCommand(cmd({ op: 'play-now', contentId: 'plex:774715' }), 'garage-tv')).toEqual({ play: '774715' });
  });

  it('ignores commands for other devices and non-commands', () => {
    expect(interpretCastCommand(cmd({ op: 'play-now', contentId: 'plex:1' }, { targetDevice: 'office-tv' }), 'garage-tv')).toBeNull();
    expect(interpretCastCommand({ topic: 'homeline:garage-tv', type: 'progress' }, 'garage-tv')).toBeNull();
    expect(interpretCastCommand(cmd({ op: 'play-now', contentId: 'plex:1' }), null)).toBeNull();
  });

  it('refuses adds and non-Plex sources with a reason', () => {
    expect(interpretCastCommand(cmd({ op: 'add', contentId: 'plex:1' }), 'garage-tv').reject.code).toBe('UNSUPPORTED');
    expect(interpretCastCommand(cmd({ op: 'play-now', contentId: 'youtube:abc' }), 'garage-tv').reject.code).toBe('UNSUPPORTED_SOURCE');
  });

  it('carries where a moved item was, its speed, volume and fit, and the move that brought it', () => {
    const decision = interpretCastCommand(cmd({
      op: 'play-now', contentId: 'plex:775444', startSeconds: 136.2, playbackRate: 1.25, paused: true,
      masterVolume: 35, fit: 'zoom', moveId: '7ce1afa9-3aa1-4e8f-8cc9-2e4c3493adcc', moveFrom: 'tablet', moveFromName: 'Tablet',
    }), 'garage-tv');
    expect(decision.play).toBe('775444');
    expect(decision.start).toEqual({ startSeconds: 136.2, playbackRate: 1.25, paused: true, masterVolume: 35, fit: 'zoom' });
    expect(decision.move).toMatchObject({ moveId: '7ce1afa9-3aa1-4e8f-8cc9-2e4c3493adcc', moveFrom: 'tablet', moveFromName: 'Tablet', startSeconds: 136.2, contentId: 'plex:775444' });
  });

  it('a masterVolume of 0 or none carries no level', () => {
    const to = { targetDevice: 'screen-a' };
    expect(interpretCastCommand(cmd({ op: 'play-now', contentId: 'plex:1', masterVolume: 0 }, to), 'screen-a')).toEqual({ play: '1' });
    expect(interpretCastCommand(cmd({ op: 'play-now', contentId: 'plex:1', masterVolume: '' }, to), 'screen-a')).toEqual({ play: '1' });
  });

  it('drops a start that is out of range instead of failing the play', () => {
    const decision = interpretCastCommand(cmd({ op: 'play-now', contentId: 'plex:1', startSeconds: -5, playbackRate: 99, fit: 'stretch' }), 'garage-tv');
    expect(decision).toEqual({ play: '1' });
  });

  it('takes the transport the phone shows', () => {
    const t = (params) => interpretCastCommand(cmd(params, { command: 'transport' }), 'garage-tv');
    expect(t({ action: 'pause' })).toEqual({ transport: { op: 'pause' } });
    expect(t({ action: 'play' })).toEqual({ transport: { op: 'play' } });
    expect(t({ action: 'stop' })).toEqual({ transport: { op: 'stop' } });
    expect(t({ action: 'seekAbs', value: 600 })).toEqual({ transport: { op: 'seek-abs', value: 600 } });
    expect(t({ action: 'seekRel', value: -10 })).toEqual({ transport: { op: 'seek-rel', value: -10 } });
    expect(t({ action: 'rate', value: 1.5 })).toEqual({ transport: { op: 'set-rate', value: 1.5 } });
    expect(t({ action: 'skipNext' }).reject.code).toBe('UNSUPPORTED');
  });

  it('a pause that carries a move id says where it went', () => {
    const d = interpretCastCommand(cmd({ action: 'pause', moveId: 'm-1', moveTo: 'tablet', moveToName: 'Tablet' }, { command: 'transport' }), 'garage-tv');
    expect(d.transport.move).toEqual({ moveId: 'm-1', moveTo: 'tablet', moveToName: 'Tablet' });
  });

  it('takes Home and Back', () => {
    const i = (action, extra = {}) => interpretCastCommand(cmd({ action, ...extra }, { command: 'input' }), 'garage-tv');
    expect(i('home')).toEqual({ input: 'home' });
    expect(i('escape')).toEqual({ input: 'escape' });
  });

  // The phone's D-pad on the garage: OK plays or pauses, left/right seek 10 s,
  // up/down step the volume the way the garage's own buttons do.
  it('maps each D-pad key to a player op', () => {
    const i = (action, extra = {}) => interpretCastCommand(cmd({ action, ...extra }, { command: 'input' }), 'garage-tv');
    expect(i('select')).toEqual({ key: { op: 'play-pause' } });
    expect(i('navigate', { direction: 'left' })).toEqual({ key: { op: 'seek-rel', value: -10 } });
    expect(i('navigate', { direction: 'right' })).toEqual({ key: { op: 'seek-rel', value: 10 } });
    expect(i('navigate', { direction: 'up' })).toEqual({ key: { op: 'volume-up' } });
    expect(i('navigate', { direction: 'down' })).toEqual({ key: { op: 'volume-down' } });
  });

  it('takes volume, fit and fullscreen, refuses other settings', () => {
    const c = (setting, value) => interpretCastCommand(cmd({ setting, value }, { command: 'config' }), 'garage-tv');
    expect(c('volume', 40)).toEqual({ config: { setting: 'volume', value: 40 } });
    expect(c('fit', 'fill')).toEqual({ config: { setting: 'fit', value: 'fill' } });
    expect(c('fullscreen', true)).toEqual({ config: { setting: 'fullscreen', value: true } });
    expect(c('shuffle', true).reject.code).toBe('UNSUPPORTED');
  });
});

describe('interpretCastCommand: Play anyway', () => {
  const play = (params) => ({
    type: 'command', command: 'transport', commandId: 'p1', ts: '2026-12-22T00:00:00.000Z', targetDevice: 'garage-tv', params: { action: 'play', ...params },
  });
  it('a play that asks to override the workout lock carries the word', () => {
    expect(interpretCastCommand(play({ override: 'governance' }), 'garage-tv')).toEqual({ transport: { op: 'play', override: 'governance' } });
  });
  it('a plain play carries none, and an unknown word is no command for this screen', () => {
    expect(interpretCastCommand(play({}), 'garage-tv')).toEqual({ transport: { op: 'play' } });
    expect(interpretCastCommand(play({ override: 'all' }), 'garage-tv')).toBeNull();
  });
});

// What the kiosk advertises is what interpretCastCommand takes: every advertised word is accepted, and every other
// word of the contract's vocabulary is refused. The advertised table cannot drift from the handler table.
describe('FITNESS_CAST_CAPABILITIES', () => {
  const asCommand = (group, word) => {
    if (group === 'transport') return cmd({ action: word, value: word === 'rate' ? 1.5 : 5 }, { command: 'transport' });
    if (group === 'input') return cmd({ action: word, ...(word === 'navigate' ? { direction: 'up' } : {}) }, { command: 'input' });
    if (group === 'config') {
      const value = { fit: 'fit', picture: { zoom: 2, x: 0.5, y: 0.5 }, fullscreen: true, volume: 50, mix: { channel: 'master', level: 50 } }[word] ?? true;
      return cmd({ setting: word, value }, { command: 'config' });
    }
    return cmd({ op: word, contentId: 'plex:1' });
  };
  const accepted = (group, word) => {
    const d = interpretCastCommand(asCommand(group, word), 'garage-tv');
    return d != null && !d.reject;
  };

  it('is a well-formed capabilities object', () => {
    expect(normalizeCapabilities(FITNESS_CAST_CAPABILITIES)).toEqual(FITNESS_CAST_CAPABILITIES);
  });

  it('lists exactly the words the handler accepts', () => {
    const vocabulary = {
      transport: TRANSPORT_ACTIONS,
      input: INPUT_ACTIONS,
      config: CONFIG_SETTINGS,
      // The kiosk's queue handling is one thing: playing an item. Edits are all refused.
      queue: QUEUE_OPS.filter((op) => !['play-now', 'play-next', 'add-up-next', 'add'].includes(op)),
      load: ['play-now', 'play-next', 'add-up-next', 'add'],
    };
    for (const [group, words] of Object.entries(vocabulary)) {
      const takes = words.filter((w) => accepted(group, w));
      expect([...FITNESS_CAST_CAPABILITIES[group]].sort(), group).toEqual([...takes].sort());
    }
  });

  it('advertises no queue edits and plays one item at a time', () => {
    expect(FITNESS_CAST_CAPABILITIES.queue).toEqual([]);
    expect(FITNESS_CAST_CAPABILITIES.load).toEqual(['play-now']);
  });
});
