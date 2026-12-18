import { describe, expect, it, vi } from 'vitest';
import { PublishSupervisorPresence } from './PublishSupervisorPresence.mjs';

function setup({ config = { supervisors: [{ id: 'parent-a', tracker: 'tracker-a' }] }, states = {} } = {}) {
  const reads = [];
  const queue = new Map(Object.entries(states).map(([tracker, value]) => [tracker, Array.isArray(value) ? [...value] : [value]]));
  const reader = {
    read: vi.fn(async ({ tracker }) => {
      reads.push(tracker);
      const list = queue.get(tracker) ?? ['unknown'];
      const state = list.length > 1 ? list.shift() : list[0];
      return { state, detail: state === 'unknown' ? 'unavailable' : null };
    }),
  };
  const sink = { publish: vi.fn(async () => {}) };
  const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn() };
  let current = config;
  const usecase = new PublishSupervisorPresence({
    supervisors: () => current, reader, sink, clock: { now: () => 1_000 }, logger,
  });
  return {
    usecase, reader, sink, logger, reads,
    setConfig(value) { current = value; },
    setState(tracker, value) { queue.set(tracker, Array.isArray(value) ? [...value] : [value]); },
    events: level => logger[level].mock.calls.map(([event]) => event),
  };
}

describe('PublishSupervisorPresence', () => {
  it('is off with no supervisors: reads nothing, publishes "not required" (home) once, logs once', async () => {
    const t = setup({ config: null });
    await t.usecase.run(); await t.usecase.run();
    expect(t.reader.read).not.toHaveBeenCalled();
    expect(t.sink.publish).toHaveBeenCalledTimes(1);
    expect(t.sink.publish).toHaveBeenLastCalledWith({ home: true, observedAt: 1_000 });
    expect(t.events('info').filter(event => event === 'location.supervisor-presence.off')).toHaveLength(1);
  });

  it('treats an empty list as off too', async () => {
    const t = setup({ config: { supervisors: [] } });
    await t.usecase.run();
    expect(t.sink.publish).toHaveBeenLastCalledWith({ home: true, observedAt: 1_000 });
    expect(t.events('info')).toContain('location.supervisor-presence.off');
  });

  it('switching the condition off (list emptied) releases a closed state', async () => {
    const t = setup({ states: { 'tracker-a': 'away' } });
    await t.usecase.run();
    expect(t.sink.publish).toHaveBeenLastCalledWith({ home: false, observedAt: 1_000 });
    t.setConfig({ supervisors: [] });
    await t.usecase.run();
    expect(t.sink.publish).toHaveBeenLastCalledWith({ home: true, observedAt: 1_000 });
  });

  it('publishes home when a supervisor is home, then only on change', async () => {
    const t = setup({ states: { 'tracker-a': 'home' } });
    await t.usecase.run(); await t.usecase.run();
    expect(t.sink.publish).toHaveBeenCalledTimes(1);
    expect(t.sink.publish).toHaveBeenLastCalledWith({ home: true, observedAt: 1_000 });
    t.setState('tracker-a', 'away');
    await t.usecase.run();
    expect(t.sink.publish).toHaveBeenCalledTimes(2);
    expect(t.sink.publish).toHaveBeenLastCalledWith({ home: false, observedAt: 1_000 });
  });

  it('counts any one supervisor home', async () => {
    const t = setup({
      config: { supervisors: [{ id: 'parent-a', tracker: 'tracker-a' }, { id: 'parent-b', tracker: 'tracker-b' }] },
      states: { 'tracker-a': 'unknown', 'tracker-b': 'home' },
    });
    await t.usecase.run();
    expect(t.sink.publish).toHaveBeenLastCalledWith({ home: true, observedAt: 1_000 });
  });

  it('counts unknown presence as not home and warns once while it stays unknown', async () => {
    const t = setup({ states: { 'tracker-a': 'unknown' } });
    await t.usecase.run(); await t.usecase.run(); await t.usecase.run();
    expect(t.sink.publish).toHaveBeenCalledTimes(1);
    expect(t.sink.publish).toHaveBeenLastCalledWith({ home: false, observedAt: 1_000 });
    expect(t.events('warn').filter(event => event === 'location.supervisor-presence.unknown')).toHaveLength(1);
    t.setState('tracker-a', 'home');
    await t.usecase.run();
    expect(t.events('info')).toContain('location.supervisor-presence.recovered');
    t.setState('tracker-a', 'unknown');
    await t.usecase.run();
    expect(t.events('warn').filter(event => event === 'location.supervisor-presence.unknown')).toHaveLength(2);
  });

  it('confirms an unknown read with a second read before counting it', async () => {
    const t = setup({ states: { 'tracker-a': ['unknown', 'home'] } });
    await t.usecase.run();
    expect(t.reads).toEqual(['tracker-a', 'tracker-a']);
    expect(t.sink.publish).toHaveBeenLastCalledWith({ home: true, observedAt: 1_000 });
    expect(t.events('warn')).not.toContain('location.supervisor-presence.unknown');
  });

  it('skips a malformed supervisor entry with one warning and still reads the rest', async () => {
    const t = setup({
      config: { supervisors: [{ id: 'parent-a' }, 'nonsense', { id: 'parent-b', tracker: 'tracker-b' }] },
      states: { 'tracker-b': 'home' },
    });
    await t.usecase.run(); await t.usecase.run();
    expect(t.reads).toEqual(['tracker-b', 'tracker-b']);
    expect(t.events('warn').filter(event => event === 'location.supervisor-presence.config-invalid')).toHaveLength(1);
    expect(t.sink.publish).toHaveBeenLastCalledWith({ home: true, observedAt: 1_000 });
  });

  it('retries a failed publish on the next run', async () => {
    const t = setup({ states: { 'tracker-a': 'home' } });
    t.sink.publish.mockRejectedValueOnce(new Error('state gates down'));
    await t.usecase.run();
    expect(t.events('warn')).toContain('location.supervisor-presence.publish-failed');
    await t.usecase.run();
    expect(t.sink.publish).toHaveBeenCalledTimes(2);
  });

  it('a reader that throws counts as unknown rather than failing the run', async () => {
    const t = setup();
    t.reader.read.mockRejectedValue(new Error('boom'));
    await expect(t.usecase.run()).resolves.toBeDefined();
    expect(t.sink.publish).toHaveBeenLastCalledWith({ home: false, observedAt: 1_000 });
  });
});

describe('PublishSupervisorPresence: unreadable config', () => {
  it('a config that throws keeps the last value (never opens on a broken file) and warns once', async () => {
    const logger = { info: vi.fn(), warn: vi.fn() };
    const sink = { publish: vi.fn() };
    const usecase = new PublishSupervisorPresence({
      supervisors: () => { throw new Error('bad yaml'); },
      reader: { read: vi.fn() }, sink, clock: { now: () => 1 }, logger,
    });
    await usecase.run(); await usecase.run();
    expect(logger.warn.mock.calls.filter(([event]) => event === 'location.supervisor-presence.config-unreadable')).toHaveLength(1);
    expect(sink.publish).not.toHaveBeenCalled();
    expect(logger.info.mock.calls.map(([event]) => event)).not.toContain('location.supervisor-presence.off');
  });
});
