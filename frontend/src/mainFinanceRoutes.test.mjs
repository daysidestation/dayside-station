import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { browserRoutesFromSource } from '../scripts/browser-route-inventory.mjs';
import { loadForPath } from './composition/generated/loaders.mjs';

const main = fileURLToPath(new URL('./main.jsx', import.meta.url));

describe('Finance routes in main.jsx', () => {
  it('/budget and /finances sit inside the BrowserAppViewport layout route', () => {
    const { routes, opaque } = browserRoutesFromSource(fs.readFileSync(main, 'utf8'), main);
    expect(opaque).toEqual([]);
    const office = routes.findIndex(row => row.path === '/office');
    for (const path of ['/budget', '/finances']) {
      const index = routes.findIndex(row => row.path === path);
      expect(index).toBeGreaterThan(-1);
      expect(index).toBeLessThan(office);
      expect(routes[index].render).toBe('SetupCheck>AuthGate:finance:scopedOnly=false:legacy=React.Fragment:FinanceApp');
    }
  });

  it('preloads the same chunk for both mounts and skips the redirect', () => {
    expect(loadForPath('/budget')).toBeTypeOf('function');
    expect(loadForPath('/finances')).toBe(loadForPath('/budget'));
    expect(loadForPath('/finance')).toBeUndefined();
  });
});
