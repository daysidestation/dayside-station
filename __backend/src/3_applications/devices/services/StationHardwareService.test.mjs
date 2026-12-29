import { expect, it } from 'vitest';
import { DeviceReportService } from './DeviceReportService.mjs';
import { StationHardwareService } from './StationHardwareService.mjs';

function fixture() {
  let now = 1_800_000_000_000;
  const clock = { now: () => now };
  let timeout;
  const reports = new DeviceReportService({ clock, scheduler: { after(ms, task) { timeout = task; return () => {}; } } });
  const service = new StationHardwareService({ reports, clock });
  const ctx = { host: 'tv', householdId: 'home', caller: 'tv', recoveryRoles: ['ant'], currentAccess: async () => true };
  const send = (revision, extra = {}, results = []) => reports.receive('tv', { householdId: 'home', results, report: {
    protocol: 'device-report.v1', build: { id: 'linux' }, commands: ['hardware-check', 'hardware-recover'],
    hardware: { schema: 'hardware.v1', ageMs: 10, revision,
      roles: [{ id: 'ant', kind: 'ant-receiver', expected: 2, usable: 0, state: 'unavailable' }],
      slots: ['a', 'b'].map(id => ({ id, role: 'ant', presence: 'present', function: 'unknown', binding: 'closed', actions: ['check', 'recover'] })),
      ...extra },
  } });
  return { send, reports, ctx, advance: ms => { now += ms; }, timeout: () => timeout(),
    request: (action, input) => service.request(ctx, action, input) };
}

it('accepts two days of minute buckets across two receivers and rejects stale or malformed reports', () => {
  const f = fixture();
  const history = ['a', 'b'].flatMap(slot => Array.from({ length: 1440 }, (_, i) => ({
    slot, at: new Date(1_800_000_000_000 - i * 60_000).toISOString(), invalid: 1, frozen: 2, accepted: 3, bpm: 77,
  })));
  expect(f.send('boot.3', { history }).ok).toBe(true);
  expect(f.reports.latest('tv').report.hardware).toBeUndefined();
  expect(f.reports.hardware('tv', 'other')).toBeNull();
  const rows = f.request('history', { slot: 'b', minutes: '1440' }).body.history;
  expect(rows).toHaveLength(1440);
  expect(rows[0]).toMatchObject({ invalid: 1, frozen: 2, accepted: 3 });
  expect(rows[0].bpm).toBeUndefined();
  expect(f.send('boot.4', { history: [{ ...history[0], frozen: -1 }] }).ok).toBe(false);
  expect(f.send('boot.2').ok).toBe(false);
  f.advance(31_000);
  f.send('boot.3');
  expect(f.request('snapshot').body.roles[0].state).toBe('unknown');
  f.send('next.1');
  expect(f.send('boot.5').ok).toBe(false);
});

it('revalidates before dispatch, deduplicates repairs, enforces cooldowns and expires results', async () => {
  const f = fixture();
  f.send('boot.1');
  const repair = { revision: 'boot.1', slot: 'b', idempotencyKey: 'once' };
  const { id } = f.request('recover', repair).body;
  expect(f.request('recover', repair).body.id).toBe(id);
  expect(f.request('recover', { ...repair, idempotencyKey: 'twice' }).status).toBe(409);
  f.ctx.currentAccess = async () => false;
  f.send('boot.2');
  expect(await f.reports.collect('tv', 0)).toEqual([]);
  expect(f.request('operation', { id }).body.state).toBe('failed');
  f.advance(12_000);
  expect(f.request('recover', { ...repair, revision: 'boot.2', idempotencyKey: 'retry' }).status).toBe(429);
  f.advance(600_000);
  expect(f.request('operation', { id }).status).toBe(404);
  f.send('boot.3');
  const timed = f.request('check', { revision: 'boot.3' }).body;
  f.advance(5000);
  expect(f.request('operation', timed).body.state).toBe('pending');
  f.timeout();
  expect(await f.reports.collect('tv', 0)).toEqual([]);
  expect(f.request('operation', timed).body.state).toBe('unknown');
});
