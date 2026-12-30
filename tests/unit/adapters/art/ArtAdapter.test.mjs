import fs from 'fs';
import os from 'os';
import path from 'path';
import { createArtAdapter } from "../../../../__app_modules/media/art/server/adapters/ArtAdapter.mjs";
import { createArtSource } from "../../../../__app_modules/media/art/server/adapters/sources/artSource.mjs";
import { Jimp } from 'jimp';

const noopLogger = { warn: () => {}, error: () => {}, debug: () => {}, info: () => {} };

let tmp;
let imgBasePath;

const metaYaml = (w, h, { artist = 'A', credit = 'C', title = 'T' } = {}) =>
  `title: ${title}\nartist: ${artist}\ndate: '1900'\norigin: O\nmedium: M\ncredit: ${credit}\nwidth: ${w}\nheight: ${h}\n`;

const writeArt = async (folder, [r, g, b], yamlStr) => {
  const dir = path.join(imgBasePath, 'art', 'classic', folder);
  fs.mkdirSync(dir, { recursive: true });
  const color = ((r << 24) | (g << 16) | (b << 8) | 0xff) >>> 0;
  await new Jimp({ width: 16, height: 12, color }).write(path.join(dir, 'art.png'));
  fs.writeFileSync(path.join(dir, 'metadata.yaml'), yamlStr);
};

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'art-'));
  imgBasePath = path.join(tmp, 'img');
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

describe('ArtAdapter', () => {
  it.each(['timeout', 'short frame'])('retries a local JPEG color sample after a %s and caches only success', async (failure) => {
    const dir = path.join(imgBasePath, 'art', 'classic', 'A painting');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'metadata.yaml'), metaYaml(1600, 1000));
    const file = path.join(dir, 'paint.JPEG');
    // A full-size fallback would produce red instead of leaving the matte blank.
    const original = await new Jimp({ width: 16, height: 10, color: 0xff0000ff }).getBuffer('image/jpeg');
    fs.writeFileSync(file, original);
    const calls = [];
    const exec = async (command, args, options) => {
      calls.push({ command, args, options });
      if (calls.length === 1) {
        if (failure === 'timeout') throw new Error('timed out');
        return { stdout: Buffer.alloc(32) };
      }
      return { stdout: Buffer.alloc(32 * 32 * 4, Buffer.from([10, 50, 90, 255])) };
    };
    const artSource = createArtSource({ imgBasePath, logger: noopLogger, exec });
    const adapter = createArtAdapter({ artSource, logger: noopLogger });
    const first = await adapter.selectFeatured();
    expect(first.matte).toBeNull();
    expect(first.panels[0].image).toBe('/media/img/art/classic/A%20painting/paint.JPEG');
    expect((await adapter.selectFeatured()).panels[0].color.average).toBe('#0a325a');
    expect((await adapter.selectFeatured()).panels[0].color.average).toBe('#0a325a');
    expect(calls).toHaveLength(2);
    const [{ command, args, options }] = calls;
    expect(command).toBe('ffmpeg');
    expect(args[args.indexOf('-i') + 1]).toBe(file);
    expect(options.timeout).toBeGreaterThan(0);
    expect(options.maxBuffer).toBe(32 * 32 * 4);
    expect(fs.readFileSync(file)).toEqual(original);
  });

  it('landscape primary → single, one panel', async () => {
    await writeArt('Land', [117, 135, 156], metaYaml(1600, 1000));
    const adapter = createArtAdapter({ imgBasePath, logger: noopLogger });
    const r = await adapter.selectFeatured({ pick: (a) => a[0] });
    expect(r.mode).toBe('single');
    expect(r.panels).toHaveLength(1);
    expect(r.panels[0].image).toContain('Land');
    expect(r.panels[0].meta.width).toBe(1600);
    expect(r.panels[0].color.average).toMatch(/^#[0-9a-f]{6}$/);
    expect(r.matte.branch).toBe('match');
  });

  it('panoramic is excluded; only taller-than-wide works are portraits', async () => {
    await writeArt('Pano', [10, 10, 10], metaYaml(3000, 1000));
    await writeArt('Land', [10, 10, 10], metaYaml(1600, 1000));
    await writeArt('Square', [10, 10, 10], metaYaml(1000, 1000));
    await writeArt('Tall', [10, 10, 10], metaYaml(800, 1200));
    const adapter = createArtAdapter({ imgBasePath, logger: noopLogger });
    let pool;
    await adapter.selectFeatured({ pick: (a) => { pool = a; return a.find((e) => e.kind === 'landscape'); } });
    expect(pool.map((e) => e.id).sort()).toEqual(['Land', 'Square', 'Tall']);
    // PORTRAIT_RATIO = 1: a square hangs single (landscape); only Tall pairs.
    expect(pool.find((e) => e.id === 'Square').kind).toBe('landscape');
    expect(pool.find((e) => e.id === 'Land').kind).toBe('landscape');
    expect(pool.find((e) => e.id === 'Tall').kind).toBe('portrait');
  });

  it('portrait primary → diptych with a companion + shared matte', async () => {
    await writeArt('P1', [200, 40, 40], metaYaml(800, 1200, { artist: 'X' }));
    await writeArt('P2', [40, 40, 200], metaYaml(800, 1200, { artist: 'X' }));
    const adapter = createArtAdapter({ imgBasePath, logger: noopLogger });
    const r = await adapter.selectFeatured({ pick: (a) => a[0] });
    expect(r.mode).toBe('diptych');
    expect(r.panels).toHaveLength(2);
    expect(r.panels[0].image).toContain('P1');
    expect(r.panels[1].image).toContain('P2');
    expect(r.matte.base).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('companion prefers same artist+credit, then artist, then credit, then any', async () => {
    await writeArt('Primary', [10, 10, 10], metaYaml(800, 1200, { artist: 'Monet', credit: 'KimballColl' }));
    await writeArt('SameArtistCredit', [10, 10, 10], metaYaml(800, 1200, { artist: 'Monet', credit: 'KimballColl' }));
    await writeArt('SameArtist', [10, 10, 10], metaYaml(800, 1200, { artist: 'Monet', credit: 'Other' }));
    await writeArt('SameCredit', [10, 10, 10], metaYaml(800, 1200, { artist: 'Renoir', credit: 'KimballColl' }));
    await writeArt('Unrelated', [10, 10, 10], metaYaml(800, 1200, { artist: 'Degas', credit: 'Misc' }));
    const adapter = createArtAdapter({ imgBasePath, logger: noopLogger });
    const r = await adapter.selectFeatured({
      pick: (a) => a.find((e) => e.folder === 'Primary') ?? a[0],
    });
    expect(r.mode).toBe('diptych');
    expect(r.panels[1].image).toContain('SameArtistCredit');
  });

  it('portrait with no companion falls back to single', async () => {
    await writeArt('Lonely', [10, 10, 10], metaYaml(800, 1200));
    const adapter = createArtAdapter({ imgBasePath, logger: noopLogger });
    const r = await adapter.selectFeatured({ pick: (a) => a[0] });
    expect(r.mode).toBe('single');
    expect(r.panels).toHaveLength(1);
  });

  it('skips macOS AppleDouble (._) sidecars', async () => {
    const dir = path.join(imgBasePath, 'art', 'classic', 'Land');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '._art.png'), 'fork');
    const color = ((10 << 24) | (10 << 16) | (10 << 8) | 0xff) >>> 0;
    await new Jimp({ width: 16, height: 10, color }).write(path.join(dir, 'real.png'));
    fs.writeFileSync(path.join(dir, 'metadata.yaml'), metaYaml(1600, 1000));
    const adapter = createArtAdapter({ imgBasePath, logger: noopLogger });
    const r = await adapter.selectFeatured({ pick: (a) => a[0] });
    expect(r.panels[0].image).toContain('real.png');
  });

  it('throws when the art directory is empty', async () => {
    fs.mkdirSync(path.join(imgBasePath, 'art', 'classic'), { recursive: true });
    const adapter = createArtAdapter({ imgBasePath, logger: noopLogger });
    await expect(adapter.selectFeatured({ pick: (a) => a[0] })).rejects.toThrow('No artwork available');
  });
});
