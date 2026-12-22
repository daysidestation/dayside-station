import { describe, expect, it } from 'vitest';
import { classifyZoom, parseZoomUrl } from './zoomInvite.mjs';
import cases from './zoomInviteCases.json';

describe('Zoom invitations', () => {
  it.each(cases.map((fixture, index) => [index, fixture]))('classifies fixture %s', (_, fixture) => {
    const { text, ...expected } = fixture;
    expect(classifyZoom(text)).toEqual(expected);
    if (expected.kind === 'join') expect(parseZoomUrl(expected.url)).toBe(expected.url);
  });

  it.each(cases.filter(fixture => fixture.kind === 'unsupported').map((fixture, index) => [index, fixture.text]))('rejects complete URL fixture %s', (_, text) => {
    expect(parseZoomUrl(text)).toBeNull();
  });

  it('rejects whitespace and controls as part of a complete URL', () => {
    expect(parseZoomUrl(' https://zoom.us/j/123456789')).toBeNull();
    expect(parseZoomUrl('https://zoom.us/j/123456789?pwd=a\tb')).toBeNull();
  });
});
