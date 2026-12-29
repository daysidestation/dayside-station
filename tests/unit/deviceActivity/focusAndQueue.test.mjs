/** J17-C: which activity is in front is one question, which session plays the queue is another. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fixtures from '../../../shared/contracts/device-activity/fixtures.json' with { type: 'json' };
import { DeviceActivityService } from '../../../__backend/src/3_applications/devices/services/DeviceActivityService.mjs';

const scheduler = { after(ms, fn) { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); } };
const entry = (schema, id, extra) => ({ ...fixtures.activities[schema].valid, id, ...extra });
const report = activities => ({ observedAt: Date.now(), activities });
const primary = snapshot => snapshot.activities.find(row => row.primary)?.id;
const session = snapshot => snapshot.activities.find(row => row.id === 'music')?.payload.sessionId;
const music = entry('media.playback', 'music');
const studio = focused => entry('piano.studio', 'studio', { focused });
const game = focused => entry('art.display', 'game', { focused });
let service, open;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(100_000);
  service = new DeviceActivityService({ scheduler });
  open = (slot, deviceId = 'tv') => service.open({ deviceId, connectionId: 'socket', slot });
});
afterEach(() => vi.useRealTimers());

it('J17-C: of two focused activities the later one is in front, releases give it back, and the music session never changes', () => {
  const player = open('player'), piano = open('piano'), arcade = open('arcade');
  service.replace(player, 1, report([music]));
  const playing = session(service.current('tv'));
  expect(playing).toBeTruthy();
  const seen = [service.replace(piano, 1, report([studio(true)]))];
  vi.advanceTimersByTime(10);
  seen.push(service.replace(arcade, 1, report([game(true)])));
  vi.advanceTimersByTime(10);
  seen.push(service.replace(arcade, 2, report([game(false)])));
  vi.advanceTimersByTime(10);
  seen.push(service.replace(arcade, 3, report([])));
  expect(seen.map(primary)).toEqual(['studio', 'game', 'studio', 'studio']);
  expect(seen.map(session)).toEqual([playing, playing, playing, playing]);
});

it('J17-C: closing one slot leaves the other slots and the other devices as they were', () => {
  const player = open('player'), piano = open('piano'), other = open('piano', 'den');
  service.replace(player, 1, report([music]));
  service.replace(piano, 1, report([studio(true)]));
  service.replace(other, 1, report([studio(true)]));
  const den = service.current('den');
  service.close(piano);
  expect(service.current('tv').activities.map(row => row.id)).toEqual(['music']);
  expect(service.current('den')).toEqual(den);
});

it('J17-C: a producer may skip revisions but never go back, and a device\'s own revisions may have gaps', () => {
  const player = open('player'), other = open('piano', 'den');
  const first = service.replace(player, 1, report([music])).revision;
  service.replace(other, 1, report([studio(true)]));
  // Another device used the numbers in between: a reader must compare, never count.
  const second = service.replace(player, 7, report([])).revision;
  expect(second).toBeGreaterThan(first + 1);
  for (const revision of [4, 7]) expect(() => service.replace(player, revision, report([music]))).toThrow('Stale producer');
  expect(service.current('tv')).toMatchObject({ revision: second, activities: [] });
});
