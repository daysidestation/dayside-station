import { describe, it, expect } from 'vitest';
import { parseSources } from "../../../../../__capabilities/device-dispatch/server/adapters/parsers/sourcesParser.mjs";

describe('parseSources', () => {
  it('partitions nfc and state sources into internal slices', () => {
    const raw = {
      livingroom: { modality: 'nfc', target: 'livingroom-tv', action: 'play-next', end: 'tv-off', end_location: 'living_room', notify_unknown: 'mobile_app_kc_phone' },
      'livingroom-state': { modality: 'state', location: 'livingroom', target: 'livingroom-tv', states: { off: { action: 'clear' } } },
    };
    const out = parseSources(raw);
    expect(out.nfc.locations.livingroom).toMatchObject({ target: 'livingroom-tv', action: 'play-next', end: 'tv-off', end_location: 'living_room', notify_unknown: 'mobile_app_kc_phone' });
    expect(out.state.locations.livingroom).toMatchObject({ target: 'livingroom-tv', states: { off: { action: 'clear' } } });
  });

  it('maps guards.authenticate.secret to auth_token and defaults location to the key', () => {
    const out = parseSources({ garage: { modality: 'nfc', target: 'garage-tv', guards: { authenticate: { secret: 'tok123' }, debounce: { windowMs: 5000 } } } });
    expect(out.nfc.locations.garage.auth_token).toBe('tok123');
    expect(out.nfc.locations.garage.debounce_ms).toBe(5000);
  });

  it('carries the debounce and authorize guards to every dispatched modality', () => {
    const guards = { debounce: { windowMs: 0 } };
    const authorize = { policy: 'auto-approve' };
    const out = parseSources({
      den: { modality: 'nfc', target: 'tv', guards, authorize },
      door: { modality: 'state', target: 'tv', guards, authorize },
      mic: { modality: 'voice', target: 'tv', guards, authorize, commands: { stop: { action: 'clear' } } },
    });
    for (const location of [out.nfc.locations.den, out.state.locations.door, out.voice.locations.mic]) {
      expect(location).toMatchObject({ debounce_ms: 0, authorize });
    }
    expect(out.nfc.locations.den.defaults).toEqual({});
  });

  it('drops and reports a source whose guard settings it cannot honour', () => {
    const onSkip = vi.fn();
    const out = parseSources({
      a: { modality: 'nfc', target: 'tv', authorize: { policy: 'adults-only' } },
      b: { modality: 'nfc', target: 'tv', guards: { debounce: { windowMs: 'soon' } } },
      c: { modality: 'nfc', target: 'tv' },
    }, { onSkip });
    expect(Object.keys(out.nfc.locations)).toEqual(['c']);
    expect(onSkip.mock.calls.map(([s]) => [s.id, s.code])).toEqual([['a', 'UNKNOWN_AUTHORIZE_POLICY'], ['b', 'INVALID_DEBOUNCE']]);
  });

  // Production never calls parseNfcLocations directly — it always arrives here,
  // where learner_action survives only by landing in toLegacyEntry's `...rest`.
  it('carries learner_action through to the nfc location', () => {
    const r = parseSources({ study: { modality: 'nfc', target: 'portal', learner_action: 'print-agenda' } });
    expect(r.nfc.locations.study.learner_action).toBe('print-agenda');
    expect(r.nfc.locations.study.defaults).toEqual({});
  });

  it('throws on non-object root, non-object entry, and unknown modality', () => {
    expect(() => parseSources('x')).toThrow();
    expect(() => parseSources({ a: 'x' })).toThrow();
    expect(() => parseSources({ a: { modality: 'telepathy', target: 't' } })).toThrow();
  });
});
