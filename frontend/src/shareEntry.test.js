// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => vi.resetModules());
afterEach(() => history.replaceState(null, '', '/'));

const enter = async address => { history.replaceState(null, '', address); return (await import('./shareEntry.js')).takeShareEntry(); };

it.each(['/share#text=private', '/share/https://youtu.be/a', '/share?url=https%3A%2F%2Fa.example%2F'])('takes what is shared out of the address: %s', async address => {
  const entry = await enter(address);
  expect(entry.endsWith(address)).toBe(true);
  expect(location.pathname + location.search + location.hash).toBe('/share');
});
it.each(['/share/screen', '/share/screen/', '/media'])('leaves another page where it is: %s', async address => {
  await enter(address);
  expect(location.pathname).toBe(address);
});
