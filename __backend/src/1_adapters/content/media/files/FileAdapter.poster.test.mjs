import { it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileAdapter } from './FileAdapter.mjs';

it('prefers a mirrored portrait poster and otherwise keeps the video frame', async () => {
  const root = mkdtempSync(join(tmpdir(), 'video-art-'));
  try {
    const files = new FileAdapter({ mediaBasePath: root });
    const id = 'video/Short films/A.mp4';
    mkdirSync(join(root, 'video/Short films'), { recursive: true });
    writeFileSync(join(root, id), '');
    expect((await files.getItem(id)).thumbnail).toContain('/local/thumbnail/');
    writeFileSync(join(root, 'video/Short films/A.jpg'), '');
    writeFileSync(join(root, 'video/Short films/Other.jpg'), '');
    expect((await files.getItem(id)).thumbnail).toBe('/api/v1/proxy/media/stream/video%2FShort%20films%2FA.jpg');
    const rows = await files.getList('files:video/Short films');
    expect(rows.map(row => row.id).sort()).toEqual(['files:' + id, 'files:video/Short films/Other.jpg']);
    mkdirSync(join(root, 'img/posters/video/Short films'), { recursive: true });
    writeFileSync(join(root, 'img/posters/video/Short films/A.jpg'), '');
    expect(await files.getItem(id)).toMatchObject({
      thumbnail: '/api/v1/static/img/posters/video/Short%20films/A.jpg',
      metadata: { artShape: 'tall' },
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
