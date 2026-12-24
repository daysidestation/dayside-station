import { describe, expect, it } from 'vitest';
import { HardwareCheckService } from './HardwareCheckService.mjs';

const checks = [
  { id: 'bike', name: 'Bike', place: 'Garage', do: 'Pedal', seen: { type: 'ant', rpm: { min: 1 } }, awake: { type: 'ant' } },
  { id: 'screen', name: 'Screen', place: 'Garage', do: 'Look', ask: 'Is it on?' },
];

function setup(kept = null) {
  const state = { now: Date.parse('2026-01-01T00:00:00Z'), kept, saves: 0 };
  const make = () => new HardwareCheckService({ readChecks: () => checks, clock: { now: () => state.now },
    store: { load: () => state.kept, save: value => { state.kept = structuredClone(value); state.saves += 1; } } });
  return { state, make, service: make(), of: (view, id) => view.checks.find(check => check.id === id) };
}

describe('HardwareCheckService', () => {
  it('passes a waiting check when its proof arrives, and shows a device it only hears', () => {
    const { service, of } = setup();
    service.start();
    service.observe({ type: 'ant', rpm: 0 });
    expect(of(service.view(), 'bike')).toMatchObject({ state: 'waiting', heardAt: '2026-01-01T00:00:00.000Z', automatic: true });
    service.observe({ type: 'ant', rpm: 50 });
    expect(of(service.view(), 'bike')).toMatchObject({ state: 'passed', by: 'signal' });
    expect(of(service.view(), 'screen')).toMatchObject({ state: 'waiting', automatic: false, ask: 'Is it on?' });
  });

  it('remembers what worked in normal use, without a round, and saves it only now and then', () => {
    const { service, state, of } = setup();
    for (let i = 0; i < 50; i += 1) { state.now += 1000; service.observe({ type: 'ant', rpm: 50 }); }
    expect(state.saves).toBe(1);
    expect(of(service.view(), 'bike')).toMatchObject({ state: 'waiting', lastWorkedAt: '2026-01-01T00:00:50.000Z' });
  });

  it('keeps the round across a restart, and lets a check be asked again', () => {
    const { service, make, of } = setup();
    service.start();
    service.answer('screen', 'failed');
    const later = make();
    expect(of(later.view(), 'screen')).toMatchObject({ state: 'failed', by: 'person' });
    expect(of(later.answer('screen', 'waiting'), 'screen').state).toBe('waiting');
    later.start();
    expect(later.view().checks.every(check => check.state === 'waiting')).toBe(true);
  });

  it('does not overrule a person, and refuses an answer it cannot use', () => {
    const { service, of } = setup();
    expect(() => service.answer('screen', 'passed')).toThrow('Start a round first');
    service.start();
    service.answer('bike', 'failed');
    service.observe({ type: 'ant', rpm: 50 });
    expect(of(service.view(), 'bike').state).toBe('failed');
    expect(service.answer('nothing', 'passed')).toBeNull();
    expect(() => service.answer('bike', 'maybe')).toThrow('Unknown answer');
  });
});
