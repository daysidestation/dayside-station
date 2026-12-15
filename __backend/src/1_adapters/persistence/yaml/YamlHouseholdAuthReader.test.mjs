import { describe, it, expect, vi } from 'vitest';
import { YamlHouseholdAuthReader } from './YamlHouseholdAuthReader.mjs';

describe('YamlHouseholdAuthReader', () => {
  it('asks the provider to refresh, then answers with the value in effect', () => {
    const calls = [];
    const configService = {
      refreshHouseholdAuth: vi.fn((ref) => { calls.push(`refresh:${ref}`); return Promise.resolve({ refreshed: true }); }),
      getHouseholdAuth: vi.fn((ref) => { calls.push(`get:${ref}`); return { phone: { token: 't' } }; }),
    };
    const reader = new YamlHouseholdAuthReader({ configService });
    expect(reader.read('dayside-android')).toEqual({ phone: { token: 't' } });
    expect(calls).toEqual(['refresh:dayside-android', 'get:dayside-android']);
  });

  it('answers null for an unsafe name, a missing credential or a failing provider', () => {
    const configService = { refreshHouseholdAuth: () => null, getHouseholdAuth: vi.fn(() => null) };
    const reader = new YamlHouseholdAuthReader({ configService });
    expect(reader.read('../x')).toBeNull();
    expect(reader.read('absent')).toBeNull();
    const broken = new YamlHouseholdAuthReader({ configService: { getHouseholdAuth() { throw new Error('boom'); } } });
    expect(broken.read('ok')).toBeNull();
  });

  it('survives a refresh that rejects', async () => {
    const configService = { refreshHouseholdAuth: () => Promise.reject(new Error('x')), getHouseholdAuth: () => ({ a: 1 }) };
    expect(new YamlHouseholdAuthReader({ configService }).read('ok')).toEqual({ a: 1 });
    await new Promise((r) => setTimeout(r, 0));
  });

  it('requires a configService', () => {
    expect(() => new YamlHouseholdAuthReader({})).toThrow(TypeError);
  });
});
