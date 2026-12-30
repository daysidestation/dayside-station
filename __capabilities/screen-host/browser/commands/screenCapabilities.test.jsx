import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { SCREEN_COMMAND_CAPABILITIES } from './screenCapabilities.js';
import { useScreenCommands } from './useScreenCommands.js';
import { normalizeCapabilities } from '@shared-contracts/media/capabilities.mjs';
import { TRANSPORT_ACTIONS, QUEUE_OPS, CONFIG_SETTINGS, INPUT_ACTIONS } from '@shared-contracts/media/commands.mjs';
import { READING_ACTIONS, READING_CHOICES } from '@shared-contracts/media/reading.mjs';

let capturedCallback = null;
vi.mock('../../../../frontend/src/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (_filter, callback) => { capturedCallback = callback; },
}));
vi.mock('../../../../frontend/src/services/WebSocketService.js', () => ({ wsService: { send: vi.fn() } }));

// What the screen framework advertises is what useScreenCommands really takes: every advertised word reaches the
// ActionBus (or the keydown path), and nothing in the contract's vocabulary is left out that it handles.
const paramsFor = (group, word) => {
  if (group === 'transport') return { command: 'transport', params: { action: word, ...(word === 'retry' ? { value: 'x' } : {}), ...(/seek/.test(word) ? { value: 5 } : {}), ...(word === 'rate' ? { value: 1.5 } : {}) } };
  if (group === 'queue') {
    const extra = {
      remove: { queueItemId: 'q1' }, jump: { queueItemId: 'q1' }, reorder: { from: 'a', to: 'b' }, undo: { operationId: 'o1' },
      'item-action': { kind: 'playNow', item: { contentId: 'plex:1' }, tappedAt: 1, operationId: 'o1' },
    }[word] ?? {};
    return { command: 'queue', params: { op: word, ...extra } };
  }
  if (group === 'load') return word === 'display'
    ? { command: 'display', params: { contentId: 'plex:1' } }
    : { command: 'queue', params: { op: word, contentId: 'plex:1' } };
  if (group === 'config') {
    const value = { shuffle: true, repeat: 'off', shader: 'dark', volume: 50, playbackRate: 1, addOnly: true, endOfQueue: 'stop', stopAfterCurrent: true, fit: 'fit', picture: { zoom: 2, x: 0.5, y: 0.5 }, fullscreen: true }[word];
    return { command: 'config', params: { setting: word, value: word === 'mix' ? { channel: 'master', level: 50 } : value } };
  }
  if (group === 'reading') {
    const extra = word === 'goTo' ? { page: 2 } : word === 'view' ? { page: 2, zoom: 2, x: 0.5, y: 0.5 } : word === 'pan' ? { direction: 'right' } : READING_CHOICES[word] ? { to: READING_CHOICES[word][0] } : {};
    return { command: 'reading', params: { action: word, ...extra } };
  }
  return { command: 'input', params: { action: word, ...(word === 'navigate' ? { direction: 'up' } : {}) } };
};

describe('SCREEN_COMMAND_CAPABILITIES', () => {
  let actionBus;
  beforeEach(() => {
    actionBus = { emit: vi.fn(), hasSubscribers: vi.fn(() => true) };
    renderHook(() => useScreenCommands({ commands: true, guardrails: { device: 'screen-a' } }, actionBus, 'screen-a', null));
  });

  it('is a well-formed capabilities object, and not empty', () => {
    expect(normalizeCapabilities(SCREEN_COMMAND_CAPABILITIES)).toEqual(SCREEN_COMMAND_CAPABILITIES);
  });

  it('covers the whole transport, config and input vocabulary, and every queue op (edits under queue, loads under load)', () => {
    expect(SCREEN_COMMAND_CAPABILITIES.transport).toEqual([...TRANSPORT_ACTIONS]);
    expect(SCREEN_COMMAND_CAPABILITIES.config).toEqual([...CONFIG_SETTINGS]);
    expect(SCREEN_COMMAND_CAPABILITIES.input).toEqual([...INPUT_ACTIONS]);
    expect([...SCREEN_COMMAND_CAPABILITIES.queue, ...SCREEN_COMMAND_CAPABILITIES.load.filter((w) => w !== 'display')].sort()).toEqual([...QUEUE_OPS].sort());
    expect(SCREEN_COMMAND_CAPABILITIES.load).toContain('display');
  });

  it('advertises every reading action, so a load can send a document to a screen that has none open yet', () => {
    expect(SCREEN_COMMAND_CAPABILITIES.reading).toEqual([...READING_ACTIONS]);
  });

  it('every advertised word is one useScreenCommands acts on', () => {
    let n = 0;
    for (const [group, words] of Object.entries(SCREEN_COMMAND_CAPABILITIES)) {
      for (const word of words) {
        actionBus.emit.mockClear();
        const { command, params } = paramsFor(group, word);
        act(() => capturedCallback({ type: 'command', command, params, commandId: `c${n++}`, targetDevice: 'screen-a' }));
        expect(actionBus.emit.mock.calls.length, `${group}:${word} reached no handler`).toBeGreaterThan(0);
        if (group === 'reading') expect(actionBus.emit).toHaveBeenCalledWith('reading:command', expect.objectContaining({ action: word }));
      }
    }
  });
});
