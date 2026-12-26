import { describe, it, expect } from 'vitest';
import { displayParams, formatDisplayRange, isCommandKind, parseDisplayRange } from './commands.mjs';
import { buildCommandEnvelope, validateCommandEnvelope } from './envelopes.mjs';

describe('display command kind', () => {
  it('isCommandKind recognizes display', () => {
    expect(isCommandKind('display')).toBe(true);
  });
  it('builds + validates a display envelope with contentId', () => {
    const env = buildCommandEnvelope({
      targetDevice: 'living', command: 'display', commandId: 'c1',
      params: { contentId: 'art:classical-evening' },
    });
    expect(env.command).toBe('display');
    expect(validateCommandEnvelope(env).valid).toBe(true);
  });
  it('rejects a display envelope missing contentId', () => {
    const env = buildCommandEnvelope({
      targetDevice: 'living', command: 'display', commandId: 'c1', params: {},
    });
    const result = validateCommandEnvelope(env);
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toMatch(/contentId/);
  });
});

describe('a display command for a document opened at a place', () => {
  const display = (params) => validateCommandEnvelope(buildCommandEnvelope({
    targetDevice: 'living', command: 'display', commandId: 'c1', params: { contentId: 'komga:b', ...params },
  }));

  it('displayParams carries the page and the range, and is unchanged without them', () => {
    expect(displayParams('komga:b', { page: 125, range: [125, 128] })).toEqual({ contentId: 'komga:b', page: 125, range: [125, 128] });
    expect(displayParams('art:x', { stay: 'under', silent: true })).toEqual({ contentId: 'art:x', stay: 'under', silent: true });
    expect(displayParams('art:x')).toEqual({ contentId: 'art:x' });
    expect(displayParams('komga:b', { page: 0, range: [9, 3] })).toEqual({ contentId: 'komga:b' });
  });

  it('reads and writes a range the way a load address spells it', () => {
    expect(parseDisplayRange('125-128')).toEqual([125, 128]);
    expect(formatDisplayRange([125, 128])).toBe('125-128');
    for (const bad of ['', '5', '9-3', '0-4', 'a-b', '1-2-3', '1.5-3', ' 1-2', '1-99999999999999999999', [1, 2], undefined]) {
      expect(parseDisplayRange(bad)).toBeNull();
    }
  });

  it('accepts a page, a range, and both', () => {
    expect([{ page: 1 }, { range: [125, 128] }, { page: 126, range: [125, 128] }, { range: [7, 7] }].map((p) => display(p).valid))
      .toEqual([true, true, true, true]);
  });

  it.each([
    [{ page: 0 }, /page/], [{ page: 1.5 }, /page/], [{ page: '125' }, /page/],
    [{ range: [9, 3] }, /range/], [{ range: [0, 3] }, /range/], [{ range: [3] }, /range/], [{ range: '3-9' }, /range/],
  ])('refuses %j', (params, words) => {
    const result = display(params);
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toMatch(words);
  });
});
