import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSpeechModule } from './composition.mjs';

const silent = { info() {}, warn() {}, error() {}, debug() {} };
const openai = () => ({ isConfigured: () => true, generateSpeechBuffer: vi.fn(async () => Buffer.from([1, 2, 3])) });
const pollySecrets = { AWS_POLLY_ACCESS_KEY_ID: 'AKID', AWS_POLLY_SECRET_ACCESS_KEY: 'sk' };
const KO_ON_POLLY = {
  provider: 'openai', voice: 'nova',
  profiles: { ko: { provider: 'polly' } },
  polly: { engine: 'neural' },
};

function withRoot(fn) {
  const root = mkdtempSync(join(tmpdir(), 'speech-comp-'));
  return Promise.resolve(fn(root)).finally(() => rmSync(root, { recursive: true, force: true }));
}

describe('a voice profile on its own provider', () => {
  it('routes ko to Polly (Seoyeon by default) and en to the primary; logs the route', () => withRoot(async (root) => {
    const info = vi.fn();
    const client = openai();
    const http = { downloadBuffer: vi.fn(async () => Buffer.from([7])) };
    const m = createSpeechModule({
      config: KO_ON_POLLY, openaiSpeechClient: client, httpClient: http, secret: (k) => pollySecrets[k] ?? null,
      clipRoot: root, spendPath: join(root, 'spend'), logger: { ...silent, info },
    });
    expect(m).toMatchObject({ enabled: true, provider: 'openai' });
    await m.getSpokenClip.execute({ text: 'Hello', lang: 'en' });
    await m.getSpokenClip.execute({ text: '안녕', lang: 'ko' });
    expect(client.generateSpeechBuffer).toHaveBeenCalledTimes(1);
    expect(http.downloadBuffer).toHaveBeenCalledTimes(1);
    expect(JSON.parse(http.downloadBuffer.mock.calls[0][1].body).VoiceId).toBe('Seoyeon');
    expect(info.mock.calls.find(([e]) => e === 'speech.enabled')[1]).toMatchObject({ provider: 'openai', routes: { ko: 'polly:neural:Seoyeon' } });
  }));

  it('falls back to the primary (with its Korean default) when the second provider cannot be built', () => withRoot(async (root) => {
    const warn = vi.fn();
    const client = openai();
    const m = createSpeechModule({
      config: KO_ON_POLLY, openaiSpeechClient: client, httpClient: { downloadBuffer: vi.fn() }, secret: () => null,
      clipRoot: root, spendPath: join(root, 'spend'), logger: { ...silent, warn },
    });
    expect(m.enabled).toBe(true);
    expect(warn.mock.calls.find(([e]) => e === 'speech.profile.fallback')[1]).toEqual({ lang: 'ko', provider: 'polly', reason: 'polly-not-configured' });
    await m.getSpokenClip.execute({ text: '안녕', lang: 'ko' });
    expect(client.generateSpeechBuffer).toHaveBeenCalledWith('안녕', expect.objectContaining({ voice: 'nova', instructions: 'Speak naturally in Korean.' }));
  }));

  it('an unknown profile provider falls back too', () => withRoot(async (root) => {
    const warn = vi.fn();
    const m = createSpeechModule({
      config: { provider: 'openai', profiles: { ko: { provider: 'nope', voice: 'x' } } }, openaiSpeechClient: openai(),
      clipRoot: root, spendPath: join(root, 'spend'), logger: { ...silent, warn },
    });
    expect(m.enabled).toBe(true);
    expect(warn.mock.calls.find(([e]) => e === 'speech.profile.fallback')[1]).toMatchObject({ lang: 'ko', provider: 'nope', reason: 'unknown-provider:nope' });
  }));
});
