import { describe, it, expect } from 'vitest';
import { IAudioIntakeGateway, isAudioIntakeGateway } from "../../../__app_modules/media/media-library/server/application/intake/ports/IAudioIntakeGateway.mjs";
import { FakeAudioIntakeGateway } from "../../../__app_modules/media/media-library/server/application/intake/test/FakeAudioIntakeGateway.mjs";

describe('IAudioIntakeGateway', () => {
  it('base methods reject until implemented', async () => {
    const port = new IAudioIntakeGateway();
    await expect(port.listSources()).rejects.toThrow(/listSources must be implemented/);
    await expect(port.readSource('x')).rejects.toThrow(/readSource must be implemented/);
    await expect(port.send('x', 'play')).rejects.toThrow(/send must be implemented/);
    await expect(port.openStream('x', {})).rejects.toThrow(/openStream must be implemented/);
  });

  it('watch is optional: supportsWatch is false and watch throws on the base', () => {
    const port = new IAudioIntakeGateway();
    expect(port.supportsWatch).toBe(false);
    expect(() => port.watch(() => {})).toThrow(/watch must be implemented/);
    expect(new FakeAudioIntakeGateway().supportsWatch).toBe(false);
    expect(new FakeAudioIntakeGateway({ watchable: true }).supportsWatch).toBe(true);
  });

  it('the watchable fake drives callbacks until stopped', () => {
    const fake = new FakeAudioIntakeGateway({ watchable: true });
    const changes = [];
    const statuses = [];
    const stop = fake.watch((src) => changes.push(src.id), { onStatus: (s) => statuses.push(s) });
    fake.emitStatus('connected');
    fake.emitSource({ id: 'pixel', name: 'Pixel', connected: true, observation: null });
    stop();
    stop();
    fake.emitSource({ id: 'pixel', name: 'Pixel', connected: true, observation: null });
    expect(changes).toEqual(['pixel']);
    expect(statuses).toEqual(['connected']);
    expect(fake.watchCalls).toBe(1);
    expect(fake.watchStops).toBe(1);
  });

  it('duck check accepts implementers and rejects others', () => {
    expect(isAudioIntakeGateway(new FakeAudioIntakeGateway())).toBe(true);
    expect(isAudioIntakeGateway({ listSources() {} })).toBe(false);
    expect(isAudioIntakeGateway(null)).toBe(false);
  });

  it('the fake reads, records sends, and can be told to fail', async () => {
    const fake = new FakeAudioIntakeGateway();
    fake.setSources([{ id: 'pixel', name: 'Pixel', connected: true, observation: null }]);
    expect(await fake.readSource('pixel')).toMatchObject({ id: 'pixel' });
    expect(await fake.readSource('nope')).toBeNull();
    await fake.send('pixel', 'pause');
    expect(fake.sends).toEqual([{ id: 'pixel', command: 'pause' }]);
    fake.setError(new Error('down'));
    await expect(fake.listSources()).rejects.toThrow('down');
    fake.setSendError(new Error('refused'));
    await expect(fake.send('pixel', 'play')).rejects.toThrow('refused');
  });
});
