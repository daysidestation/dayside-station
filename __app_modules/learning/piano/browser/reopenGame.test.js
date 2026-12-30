// @vitest-environment dayside-dom
import { beforeEach, expect, it, vi } from 'vitest';
import { REOPEN_MS, rememberGame, takeGame } from './reopenGame.js';

beforeEach(() => {
  const kept = new Map();
  vi.stubGlobal('sessionStorage', { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k) });
  Object.defineProperty(window, 'sessionStorage', { value: globalThis.sessionStorage, configurable: true });
});

it('hands the game back once', () => {
  rememberGame('checkers', 1000);
  expect(takeGame(4000)).toBe('checkers');
  expect(takeGame(4000)).toBeNull();
});
it('forgets a game from long ago, and survives a tab with nothing or nonsense in it', () => {
  rememberGame('checkers', 1000);
  expect(takeGame(1000 + REOPEN_MS)).toBeNull();
  expect(takeGame()).toBeNull();
  window.sessionStorage.setItem('dayside.piano.reopen', '{oops');
  expect(takeGame()).toBeNull();
});
