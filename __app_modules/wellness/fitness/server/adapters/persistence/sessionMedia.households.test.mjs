import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FilesystemScreenshotStore } from '../FilesystemScreenshotStore.mjs';
import { FilesystemSessionTrashStore } from '../FilesystemSessionTrashStore.mjs';
import { SessionService } from '../../application/services/SessionService.mjs';
import { TrashRetentionSweep } from '../../application/usecases/TrashRetentionSweep.mjs';
import { LegacySessionMedia } from './LegacySessionMedia.mjs';
import { YamlRecapSnapshotStore } from './YamlRecapSnapshotStore.mjs';
import { YamlSessionDatastore } from './YamlSessionDatastore.mjs';

const ID = '20261010021500';
const OTHER = '20261010023000';
const DATE = '2026-10-10';
const T0 = Date.parse('2026-10-10T02:15:00Z');
const b64 = (text) => Buffer.from(text).toString('base64');

let root, store, service, screenshots, recap, logger, configService;
const media = (...parts) => path.join(root, 'media', 'fitness', ...parts);
const tree = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String)
  .filter((name) => fs.statSync(path.join(dir, name)).isFile()).sort() : null);

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'fitness-media-'));
  logger = { warn: vi.fn(), info() {}, debug() {}, error() {} };
  configService = {
    getAllHouseholdIds: () => ['house-a', 'house-b'], getDefaultHouseholdId: () => 'house-a',
    getHouseholdPath: (rel, hid) => path.join(root, 'data', hid ?? 'house-a', rel),
  };
  store = new YamlSessionDatastore({ configService, mediaRoot: path.join(root, 'media'), logger });
  service = new SessionService({ sessionStore: store, defaultHouseholdId: 'house-a', logger });
  screenshots = new FilesystemScreenshotStore({ sessionService: service, logger });
  recap = new YamlRecapSnapshotStore({ sessionDatastore: store, logger });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const seed = (householdId, id = ID, extra = {}) => store.save({
  sessionId: id, version: 3, timezone: 'UTC', participants: { rider: { display_name: 'Rider' } },
  session: { id, date: DATE, start: '2026-10-10 02:15:00', end: '2026-10-10 02:25:00', duration_seconds: 600 },
  timeline: { interval_seconds: 5, tick_count: 0, series: {}, events: [] }, ...extra,
}, householdId);
const shoot = (householdId, index, text, id = ID) => screenshots.saveCapture({
  sessionId: id, householdId, role: 'camera', index, image: b64(text), mediaType: 'image/jpeg', timestamp: T0 + index * 1000,
});
const frames = async (householdId, id = ID) => {
  const list = await recap.listCaptures(id, householdId);
  return Promise.all(list.map(async ({ captureId }) => String(await recap.readCapture(captureId))));
};
/** A folder as versions before the household key wrote it. */
function legacyFolder(texts, id = ID) {
  const dir = media('sessions', DATE, id);
  fs.mkdirSync(path.join(dir, 'screenshots'), { recursive: true });
  const captures = texts.map((text, index) => {
    const filename = `${DATE}_${String(index).padStart(4, '0')}.jpg`;
    fs.writeFileSync(path.join(dir, 'screenshots', filename), text);
    return { index, filename, path: `fitness/sessions/${DATE}/${id}/screenshots/${filename}`, timestamp: T0 + index * 1000, role: 'camera' };
  });
  fs.writeFileSync(path.join(dir, 'snapshots.yml'), JSON.stringify({ updatedAt: T0, captures }));
  return dir;
}

describe('SD05.4: two households with the same session ID', () => {
  it('keep separate frames and manifests, and deleting one leaves the other', async () => {
    await seed('house-a'); await seed('house-b');
    await shoot('house-a', 0, 'a0'); await shoot('house-b', 0, 'b0'); await shoot('house-b', 1, 'b1');
    expect(await frames('house-a')).toEqual(['a0']);
    expect(await frames('house-b')).toEqual(['b0', 'b1']);

    await store.delete(ID, 'house-a');
    expect(await store.findById(ID, 'house-a')).toBeNull();
    expect(tree(media('households', 'house-a', 'sessions'))).toEqual([]);
    expect(await frames('house-b')).toEqual(['b0', 'b1']);
    expect(await store.findById(ID, 'house-b')).toMatchObject({ snapshots: { captures: [{ index: 0 }, { index: 1 }] } });
  });

  it('trash their frames apart, and the retention sweep reaches both and the old trash', async () => {
    await seed('house-a'); await seed('house-b');
    await shoot('house-a', 0, 'a0'); await shoot('house-b', 0, 'b0');
    await recap.moveToTrash(ID, 'house-a', { now: T0 });
    expect(await frames('house-b')).toEqual(['b0']);
    await recap.moveToTrash(ID, 'house-b', { now: Date.now() });
    fs.mkdirSync(media('_trash', DATE, OTHER), { recursive: true });
    fs.utimesSync(media('_trash', DATE, OTHER), new Date(T0), new Date(T0));

    const sweep = new TrashRetentionSweep({ logger, trashStore: new FilesystemSessionTrashStore({ mediaDir: path.join(root, 'media') }) });
    expect(await sweep.run({ now: Date.now() + 1000 })).toMatchObject({ scanned: 3, deleted: 2, kept: 1, prunedDates: 2, errors: 0 });
    expect(tree(media('households', 'house-b', '_trash'))).toEqual([`${DATE}/${ID}/screenshots/${DATE}_0000.jpg`]);
    expect(fs.existsSync(media('_trash', DATE))).toBe(false);
  });

  it('refuses a household ID that is not one folder name', () => {
    configService.getAllHouseholdIds = () => [];
    expect(() => store.getStoragePaths(ID, '../house-b')).toThrow(expect.objectContaining({ code: 'INVALID_HOUSEHOLD_ID' }));
  });
});

describe('SD05.4: the old shared folder', () => {
  it('is read by its only owner, beside new frames, and is not written to or moved', async () => {
    const dir = legacyFolder(['old0', 'old1']);
    await seed('house-a');
    const before = tree(dir);
    expect(await frames('house-a')).toEqual(['old0', 'old1']);
    // A replayed index holds a different picture: it must not take the old frame's name.
    expect((await shoot('house-a', 0, 'new')).capture.order).toBe(2);
    expect((await frames('house-a')).sort()).toEqual(['new', 'old0', 'old1']);
    expect(tree(dir)).toEqual(before);
    expect(tree(media('households', 'house-a', 'sessions', DATE, ID))).toEqual([`screenshots/${DATE}_0002.jpg`, 'snapshots.yml']);
  });

  it('is read by nobody when two households claim it, and survives both deletes', async () => {
    const dir = legacyFolder(['old0']);
    await seed('house-a'); await seed('house-b');
    const before = tree(dir);
    expect(await frames('house-a')).toEqual([]);
    expect(await frames('house-b')).toEqual([]);
    expect((await store.findById(ID, 'house-b')).snapshots).toBeUndefined();

    await store.delete(ID, 'house-a');
    // B is the only record left. The dispute is remembered, so B does not inherit A's pictures.
    expect(await frames('house-b')).toEqual([]);
    await store.delete(ID, 'house-b');
    expect(tree(dir)).toEqual(before);
    expect(new LegacySessionMedia({ mediaRoot: path.join(root, 'media'), configService }).index())
      .toMatchObject({ owned: [], unclaimed: [], shared: [{ id: ID, households: ['house-a', 'house-b'], files: 2 }] });
  });

  it('is read by nobody when no household has the session', async () => {
    const dir = legacyFolder(['old0']);
    expect(store.getStoragePaths(ID, 'house-a').legacyMedia).toBeNull();
    await store.delete(ID, 'house-a');
    expect(tree(dir)).toHaveLength(2);
    expect(new LegacySessionMedia({ mediaRoot: path.join(root, 'media'), configService }).index().unclaimed)
      .toEqual([{ date: DATE, id: ID, households: [], files: 2 }]);
  });

  it('goes with its only owner when that owner deletes the session', async () => {
    const dir = legacyFolder(['old0']);
    await seed('house-a');
    await store.delete(ID, 'house-a');
    expect(fs.existsSync(dir)).toBe(false);
  });

  it('follows its only owner into that household trash after a recap', async () => {
    legacyFolder(['old0']);
    await seed('house-a');
    await shoot('house-a', 1, 'new1');
    await recap.cleanup(ID, 'house-a');
    expect(tree(media('households', 'house-a', '_trash', DATE, ID))).toEqual([
      `screenshots-shared/${DATE}_0000.jpg`, `screenshots/${DATE}_0001.jpg`,
    ]);
    expect(await frames('house-a')).toEqual([]);
  });

  it('is merged from its only owner, and refused when its owner is not clear', async () => {
    legacyFolder(['old0']);
    await seed('house-a'); await seed('house-a', OTHER);
    const { files, captures } = await store.copyCaptures(ID, OTHER, 'house-a');
    expect(captures).toHaveLength(1);
    expect(await store.missingCaptureFiles(OTHER, 'house-a', Object.values(files))).toEqual([]);
    expect(await store.retireMergedSource(ID, OTHER, 'house-a', files)).toEqual({ retired: true, leftover: [] });
    expect(fs.existsSync(media('sessions', DATE, ID))).toBe(false);

    legacyFolder(['old0']);
    await seed('house-a'); await seed('house-b');
    await expect(store.copyCaptures(ID, OTHER, 'house-a')).rejects.toMatchObject({ code: 'LEGACY_MEDIA_OWNER_UNCLEAR' });
  });

  it('starting the store and reading changes nothing on disk', async () => {
    legacyFolder(['old0']); legacyFolder(['x'], OTHER);
    await seed('house-a');
    const before = tree(root);
    const again = new YamlSessionDatastore({ configService, mediaRoot: path.join(root, 'media'), logger });
    await again.findById(ID, 'house-a'); await again.findByDate(DATE, 'house-a');
    await new YamlRecapSnapshotStore({ sessionDatastore: again, logger }).listCaptures(ID, 'house-a');
    expect(tree(root).filter((name) => !name.includes('_index'))).toEqual(before.filter((name) => !name.includes('_index')));
  });
});
