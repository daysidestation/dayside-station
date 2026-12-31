import { expect, it } from 'vitest';
import { artifactKey } from './StarterCatalog.mjs';

const pack = { id: 'fitness', version: '1' };

it('resolves a manifest reference without host paths or storage access', () => {
  expect(artifactKey(pack, { path: 'lesson/one.mp4' })).toBe('fitness/1/lesson/one.mp4');
});

it.each(['c:/file', 'a\\b', '/absolute', '../x', 'dir/../x', 'x//y', 'con.txt', 'dir/LPT1', 'x.', 'x%2fy'])(
  'rejects a nonportable reference %s', path => {
    expect(() => artifactKey(pack, { path })).toThrow();
    expect(() => artifactKey({ ...pack, id: path }, { path: 'file' })).toThrow();
  });
