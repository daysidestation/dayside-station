import { describe, expect, it } from 'vitest';
import { lessonCallPianos } from './lessonCalls.mjs';

describe('lessonCallPianos', () => {
  it('asks before opening a microphone unless the piano says otherwise', () => {
    expect(lessonCallPianos({ screensaver: { deviceId: 'tablet' } })).toEqual([{ deviceId: 'tablet', label: null, answer: 'ask' }]);
    expect(lessonCallPianos({ lessonCalls: 'drop-in', pianos: {
      den: { label: 'Den', screensaver: { deviceId: 'den' } }, hall: { screensaver: { deviceId: 'hall' }, lessonCalls: 'off' },
      attic: { lessonCalls: 'always', screensaver: { deviceId: 'attic' } },
    } }).map(row => [row.deviceId, row.answer])).toEqual([['den', 'drop-in'], ['hall', 'off'], ['attic', 'off']]);
  });
  it('offers no piano without a tablet', () => { expect(lessonCallPianos({})).toEqual([]); expect(lessonCallPianos(null)).toEqual([]); });
});
