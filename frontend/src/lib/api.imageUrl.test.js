import { describe, expect, it } from 'vitest';
import { normalizeImageUrl } from './api.mjs';

describe('normalizeImageUrl', () => {
  it('turns the address a list stores into one the server answers', () => {
    expect(normalizeImageUrl('/media/img/lists/song.jpg')).toMatch(/\/api\/v1\/static\/img\/lists\/song\.jpg$/);
  });

  it.each(['/api/v1/proxy/plex/thumb/1', 'https://example.org/a.jpg', 'data:image/png;base64,AA', '', null, undefined])('leaves %s alone', (url) => {
    expect(normalizeImageUrl(url)).toBe(url);
  });
});
