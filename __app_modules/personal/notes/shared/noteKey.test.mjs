import { expect, it } from 'vitest';
import { isNoteKey, noteKey } from './noteKey.mjs';

it('names a note in ten letters that stay the same', () => {
  expect(noteKey('0'.repeat(32))).toBe('AAAAAAAAAA');
  expect(noteKey('f'.repeat(32))).toBe('__________');
  expect(noteKey('0123456789abcdef0123456789abcdef')).toBe('ASNFZ4mrze');
  expect(noteKey('0123456789abcdef0123456789abcdef')).toBe(Buffer.from('0123456789abcdef', 'hex').toString('base64url').slice(0, 10));
});

it('leaves an ID of another form as it is', () => {
  expect(noteKey('shopping')).toBe('shopping');
  expect(isNoteKey('ASNFZ4mrze')).toBe(true);
  expect(isNoteKey('0123456789abcdef0123456789abcdef')).toBe(false);
});
