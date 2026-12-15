import { describe, it, expect, vi } from 'vitest';
import { DaysideAndroidArcadeKioskClient } from './DaysideAndroidArcadeKioskClient.mjs';
import { KioskArcadeGameSpeaker } from './KioskArcadeGameSpeaker.mjs';
import { RetroArchArcadeGameObservationSource } from '../RetroArchArcadeGameObservationSource.mjs';

const ok = (data = {}) => ({ ok: true, data: { ok: true, ...data } });
const quiet = { debug() {}, info() {}, warn() {}, error() {} };

function build({ get = vi.fn(async () => ok()), post = vi.fn(async () => ok()) } = {}) {
  const restClient = { get, post, delete: vi.fn() };
  return { client: new DaysideAndroidArcadeKioskClient({ restClient }), get, post };
}

describe('DaysideAndroidArcadeKioskClient', () => {
  it('requires a rest client', () => {
    expect(() => new DaysideAndroidArcadeKioskClient({})).toThrow(/restClient/);
  });

  it('readForeground reads what is in front from GET /lockdown', async () => {
    const { client, get } = build({
      get: vi.fn(async () => ok({ locked: true, foreground: 'com.example.emulator', allowedApps: [] })),
    });

    const result = await client.readForeground();

    expect(get).toHaveBeenCalledWith('/lockdown');
    expect(result.ok).toBe(true);
    expect(result.data).toMatchObject({ foreground: 'com.example.emulator' });
  });

  it('reads the foreground whatever else /lockdown carries', async () => {
    const { client } = build({ get: vi.fn(async () => ok({ locked: true, mode: 'owner', homeIsKiosk: true, homeAlias: false, required: true, ownerHold: false, ownerRefused: false, recallsHeldBack: 0, recallsSinceBoot: 3, lastRecall: { how: 'home+service-start-unverified', atMs: 5 }, allowedApps: [], foreground: 'com.example.emulator', kioskInForeground: false })) });
    const result = await client.readForeground();
    expect(result.data.foreground).toBe('com.example.emulator');
  });

  it('reads a missing or non-string foreground as null', async () => {
    const { client } = build({ get: vi.fn(async () => ok({ locked: true, foreground: 42 })) });
    await expect(client.readForeground()).resolves.toMatchObject({ ok: true, data: { foreground: null } });
  });

  it('returnToKiosk posts /kiosk/foreground', async () => {
    const { client, post } = build({ post: vi.fn(async () => ok({ kioskInForeground: true })) });
    const result = await client.returnToKiosk();
    expect(post).toHaveBeenCalledWith('/kiosk/foreground');
    expect(result.ok).toBe(true);
  });

  it('speak posts the text, and the locale when given, to /speak', async () => {
    const { client, post } = build({ post: vi.fn(async () => ok({ queued: true })) });
    const result = await client.speak('Five minutes left', { locale: 'en-US' });
    await client.speak('Time is up');
    expect(post.mock.calls).toEqual([
      ['/speak', { text: 'Five minutes left', locale: 'en-US' }],
      ['/speak', { text: 'Time is up' }],
    ]);
    expect(result.ok).toBe(true);
  });

  it('passes a device failure through unchanged', async () => {
    const failure = { ok: false, code: 'UNREACHABLE', error: 'connect ECONNREFUSED' };
    const { client } = build({ get: vi.fn(async () => failure), post: vi.fn(async () => failure) });
    await expect(client.readForeground()).resolves.toEqual(failure);
    await expect(client.returnToKiosk()).resolves.toEqual(failure);
    await expect(client.speak('hello')).resolves.toEqual(failure);
  });

  it('shows and clears a web overlay through POST /kiosk/overlay', async () => {
    const { client, post } = build({ post: vi.fn(async () => ok({ shown: true, kind: 'web' })) });
    await client.showWebOverlay('https://x.test/film.html', 'top');
    await client.clearOverlay();
    expect(post.mock.calls).toEqual([
      ['/kiosk/overlay', { url: 'https://x.test/film.html', gravity: 'top' }],
      // Only the web layer: an operator's text message is a separate layer.
      ['/kiosk/overlay', { url: '' }],
    ]);
  });

  it('drives the arcade speaker', async () => {
    const { client, post } = build({ post: vi.fn(async () => ok({ queued: true })) });
    const speaker = new KioskArcadeGameSpeaker({ clientsByDevice: new Map([['tv', client]]), logger: quiet });
    await expect(speaker.say('tv', 'Time is up')).resolves.toBe(true);
    expect(post).toHaveBeenCalledWith('/speak', { text: 'Time is up' });
  });

  it('gives the arcade observation source its foreground reading', async () => {
    const { client } = build({ get: vi.fn(async () => ok({ foreground: 'com.example.emulator' })) });
    const source = new RetroArchArcadeGameObservationSource({
      kioskClient: client, adbAdapter: null, packageName: 'com.example.emulator',
      logReader: null, resolveContent: async () => null, pollIntervalMs: 1000, logger: quiet,
    });
    // Emulator in front, no ADB to confirm play: foreground-only, from the kiosk.
    await expect(source.observe('tv')).resolves.toMatchObject({ loaded: true, channel: 'kiosk', degraded: true });
  });
});
