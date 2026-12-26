import { expect, it } from 'vitest';
import { readerKey } from './readerKey.js';

it.each([
  ['4', 'Numpad4', 'ArrowLeft'], ['6', 'Numpad6', 'ArrowRight'], ['7', 'Numpad7', '['], ['9', 'Numpad9', ']'],
  ['0', 'Numpad0', '0'], ['5', 'Numpad5', 'Enter'], ['/', 'NumpadDivide', 'Escape'], ['+', 'NumpadAdd', '+'],
  ['Enter', 'NumpadEnter', 'Enter'], ['PageUp', 'Numpad9', 'PageUp'], ['4', 'Digit4', '4'], ['/', 'Slash', '/'], ['G', 'KeyG', 'g'],
])('%s from %s is %s', (key, code, expected) => { expect(readerKey({ key, code })).toBe(expected); });
