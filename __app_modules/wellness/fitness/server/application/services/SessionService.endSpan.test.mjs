// @vitest-environment node
// SD05.3: ending a session with a new end time must store that end and the
// duration that follows from it. These tests drive the real service, the real
// serializer and the real YAML adapter against a temp directory.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { SessionService } from './SessionService.mjs';
import { FitnessSessionOperations } from './FitnessSessionOperations.mjs';
import { serializeSession } from '../sessionRecords.mjs';
import { YamlSessionDatastore } from '../../adapters/persistence/YamlSessionDatastore.mjs';
import { saveYaml, loadYamlSafe } from '#system/utils/FileIO.mjs';

const HH = 'test-house';
const TZ = 'America/Denver';
const DATE = '2026-10-10';
const ID = '20261010180000';
// 2026-10-10 18:00:00 in America/Denver (UTC-6 on that date).
const START_MS = Date.UTC(2026, 9, 11, 0, 0, 0);

const v3Record = (overrides = {}) => ({
  version: 3,
  sessionId: ID,
  session: { id: ID, date: DATE, start: `${DATE} 18:00:00.000`, end: `${DATE} 18:00:15.000`, duration_seconds: 15, source: 'garage' },
  timezone: TZ,
  participants: { 'rider-a': { display_name: 'Rider A', is_primary: true, hr_device: '10001' } },
  timeline: { interval_seconds: 5, tick_count: 3, encoding: 'rle', series: { 'rider-a:hr': '[[120,3]]' }, events: [] },
  ...overrides,
});

const v2Record = () => ({
  sessionId: ID,
  startTime: START_MS,
  endTime: START_MS + 15_000,
  durationMs: 15_000,
  timezone: TZ,
  roster: [{ name: 'Rider A', isPrimary: true, hrDeviceId: '10001' }],
  // One event keeps the record out of the junk rule that hides empty sessions from lists.
  timeline: { series: {}, events: [{ type: 'session_start', timestamp: START_MS }] },
});

describe('SD05.3 ending a session stores the edited span', () => {
  let tmpDir; let store; let service; let filePath;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitness-end-span-'));
    store = new YamlSessionDatastore({
      configService: { getHouseholdPath: (p) => path.join(tmpDir, 'data', p) },
      mediaRoot: path.join(tmpDir, 'media'),
    });
    service = new SessionService({ sessionStore: store, defaultHouseholdId: HH });
    filePath = store.getStoragePaths(ID, HH).sessionFilePath;
  });

  afterEach(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });

  const onDisk = () => loadYamlSafe(filePath);

  it('v3: a 15 s session ended at 40 s reloads with end 40 s and duration 40 s', async () => {
    saveYaml(filePath, v3Record());

    await service.endSession(ID, HH, START_MS + 40_000);

    const stored = onDisk();
    expect(stored.finalized).toBe(true);
    expect(stored.session.end).toBe(`${DATE} 18:00:40`);
    expect(stored.session.duration_seconds).toBe(40);
    // The start was not edited, so its stored text is left as it was.
    expect(stored.session.start).toBe(`${DATE} 18:00:00.000`);

    const reloaded = await service.getSession(ID, HH);
    expect(reloaded.startTime).toBe(START_MS);
    expect(reloaded.endTime).toBe(START_MS + 40_000);
    expect(reloaded.durationMs).toBe(40_000);
  });

  it('v3: the returned session, its projection, the ended event and the list row agree with the file', async () => {
    saveYaml(filePath, v3Record());
    const published = [];
    const operations = new FitnessSessionOperations({
      sessions: service, publications: { ended: (payload) => published.push(payload) }, logger: {},
    });

    // An end with a sub-second part: the file keeps whole seconds.
    const ended = await operations.end(ID, HH, START_MS + 40_250);

    const reloaded = await service.getSession(ID, HH);
    expect(ended.endTime).toBe(reloaded.endTime);
    expect(ended.durationMs).toBe(reloaded.durationMs);
    expect(reloaded.endTime).toBe(START_MS + 40_000);
    expect(reloaded.durationMs).toBe(40_000);

    expect(published).toEqual([{
      sessionId: ID, learnerIds: ['rider-a'], endMs: reloaded.endTime, startMs: START_MS, finalized: true, householdId: HH,
    }]);

    const projected = serializeSession(reloaded);
    expect(projected.session.end).toBe(`${DATE} 18:00:40`);
    expect(projected.session.duration_seconds).toBe(40);

    const [row] = await service.listSessionsByDate(DATE, HH);
    expect(row.startTime).toBe(START_MS);
    expect(row.durationMs).toBe(40_000);
    expect(row.startTime + row.durationMs).toBe(reloaded.endTime);
  });

  it('v2: a 15 s session ended at 40 s reloads with end 40 s and duration 40 s at the root', async () => {
    saveYaml(filePath, v2Record());
    const published = [];
    const operations = new FitnessSessionOperations({
      sessions: service, publications: { ended: (payload) => published.push(payload) }, logger: {},
    });

    const ended = await operations.end(ID, HH, START_MS + 40_000);

    const stored = onDisk();
    expect(stored.session).toBeUndefined();
    expect(stored.endTime).toBe(START_MS + 40_000);
    expect(stored.durationMs).toBe(40_000);
    expect(stored.finalized).toBe(true);

    const reloaded = await service.getSession(ID, HH);
    expect(reloaded.endTime).toBe(START_MS + 40_000);
    expect(reloaded.durationMs).toBe(40_000);
    expect(ended.endTime).toBe(reloaded.endTime);
    expect(ended.durationMs).toBe(40_000);

    const [row] = await service.listSessionsByDate(DATE, HH);
    expect(row.durationMs).toBe(40_000);
  });

  it('writes an end at any hour of the day in a form the adapter reads back to the same instant', async () => {
    for (const hour of [0, 1, 11, 12, 13, 23]) {
      const hh = String(hour).padStart(2, '0');
      const id = `20261010${hh}0000`;
      const start = START_MS - 18 * 3_600_000 + hour * 3_600_000;
      saveYaml(store.getStoragePaths(id, HH).sessionFilePath, v3Record({
        sessionId: id,
        session: { id, date: DATE, start: `${DATE} ${hh}:00:00`, end: `${DATE} ${hh}:00:15`, duration_seconds: 15 },
      }));

      await service.endSession(id, HH, start + 40_000);

      const reloaded = await service.getSession(id, HH);
      expect([hour, reloaded.startTime, reloaded.endTime, reloaded.durationMs])
        .toEqual([hour, start, start + 40_000, 40_000]);
    }
  });

  it('an edit that does not touch the span leaves contradictory stored times as they are', async () => {
    // Shape seen in history: a stored duration about 30 minutes longer than the span.
    const contradictory = v3Record({
      session: { id: ID, date: DATE, start: `${DATE} 18:00:00.000`, end: `${DATE} 18:20:00.000`, duration_seconds: 3000 },
    });
    saveYaml(filePath, contradictory);

    await service.addSnapshot(ID, { filename: 'frame-0001.jpg', timestamp: START_MS + 5_000 }, HH, START_MS + 5_000);

    expect(onDisk().session).toEqual(contradictory.session);
  });

  it('a root field the entity does not model survives load, edit and save', async () => {
    saveYaml(filePath, v3Record({ route_plan: { loops: 3, surface: 'gravel' }, coach_note: 'steady' }));

    await service.endSession(ID, HH, START_MS + 40_000);

    const stored = onDisk();
    expect(stored.route_plan).toEqual({ loops: 3, surface: 'gravel' });
    expect(stored.coach_note).toBe('steady');
    const reloaded = await service.getSession(ID, HH);
    expect(reloaded.extensions).toEqual({ route_plan: { loops: 3, surface: 'gravel' }, coach_note: 'steady' });
    expect(serializeSession(reloaded).route_plan).toEqual({ loops: 3, surface: 'gravel' });
  });

  it('a whole-session save keeps stored extension fields and takes none from the payload', async () => {
    saveYaml(filePath, v3Record({ route_plan: { loops: 3 } }));

    await service.saveSession({ ...v3Record(), stray_client_field: 'x', extensions: { smuggled: true } }, HH);

    const stored = onDisk();
    expect(stored.route_plan).toEqual({ loops: 3 });
    expect(stored.stray_client_field).toBeUndefined();
    expect(stored.smuggled).toBeUndefined();
    expect(stored.extensions).toBeUndefined();
  });
});
