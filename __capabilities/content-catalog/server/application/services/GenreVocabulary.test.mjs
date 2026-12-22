import { describe, it, expect, vi } from 'vitest';
import { GenreVocabulary } from './GenreVocabulary.mjs';

const logger = { info() {}, warn() {} };
function setup({ kept = {}, answer = { Holiday: ['Christmas', 'Xmas'] }, ...options } = {}) {
  const store = { load: () => kept, save: vi.fn() };
  const chatStructured = vi.fn(async () => ({ genres: answer }));
  const aiGateway = { isConfigured: () => true, chatStructured };
  return { words: new GenreVocabulary({ aiGateway, store, logger, ...options }), store, chatStructured };
}

describe('GenreVocabulary', () => {
  it('learns other words for a genre once, and keeps them', async () => {
    const { words, store, chatStructured } = setup();
    await words.prepare(['Holiday', 'Jazz']);
    await words.prepare(['Holiday', 'Jazz']);
    expect(chatStructured).toHaveBeenCalledTimes(1);
    expect(store.save).toHaveBeenCalledWith({ Holiday: ['Christmas', 'Xmas'], Jazz: [] });
    expect(words.means('christmas', 'Holiday')).toBe(true);
    expect(words.means('christmas', 'Jazz')).toBe(false);
  });

  it('asks only about new names and never touches a kept entry', async () => {
    const { words, chatStructured } = setup({ kept: { Holiday: ['yuletide'] }, answer: { Jazz: ['swing'] } });
    await words.prepare(['Holiday', 'Jazz']);
    expect(chatStructured.mock.calls[0][0][1].content).toBe('["Jazz"]');
    expect(words.means('yuletide', 'Holiday')).toBe(true);
  });

  it('uses what is kept without a provider, survives a failure, and does nothing when off', async () => {
    const offline = setup({ kept: { Holiday: ['christmas'] } });
    offline.chatStructured.mockRejectedValue(new Error('down'));
    await offline.words.prepare(['Holiday', 'Jazz']);
    expect(offline.words.means('christmas', 'Holiday')).toBe(true);
    const off = setup({ enabled: () => false });
    await off.words.prepare(['Holiday']);
    expect(off.chatStructured).not.toHaveBeenCalled();
  });
});
