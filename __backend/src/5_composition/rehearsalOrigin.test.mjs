import { it, expect } from 'vitest';
import { realpathSync, mkdtempSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rehearsalOrigin } from '../../../__capabilities/starter-library/server/public.mjs';
import { starterLibrarySettings } from './starterLibrary.mjs';

it('uses only the explicit demo folder and keeps configured HTTPS origins independent', async () => {
  expect(starterLibrarySettings({}).artifactFetch).toBeUndefined();
  expect(starterLibrarySettings({ DAYSIDE_DEMO_CDN: 'true', DAYLIGHT_STARTER_LIBRARY_ARTIFACT_ORIGIN: 'https://example.org/' }).artifactFetch).toBeUndefined();
  expect(starterLibrarySettings({ DAYSIDE_DEMO_CDN: 'true' }).artifactFetch).toBeTypeOf('function');
  const folder = mkdtempSync(join(realpathSync(tmpdir()),'cdn-'));
  try {
    const { artifactOrigin: url, artifactFetch: read } = rehearsalOrigin(folder);
    const init = { method: 'GET', credentials: 'omit', redirect: 'error', headers: { Accept: 'text/plain' } };
    writeFileSync(join(folder,'a-b'),'sample');
    symlinkSync(join(folder,'a-b'),join(folder,'link'));
    const res = await read(url+'a-b',init);
    expect(await res.text()).toBe('sample');
    expect(res.headers.get('content-length')).toBe('6');
    for (const name of ['link','%2e%2e/out','a%2fb','missing']) await expect(read(url+name,init)).rejects.toThrow();
    await expect(read('https://example.org/a',init)).rejects.toThrow();
  } finally { rmSync(folder,{recursive:true,force:true}); }
});
