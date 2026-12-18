import { describe, it, expect, vi } from 'vitest';
import { createIdentityRelay } from './identityRelay.mjs';

const profiles = () => new Map([
  ['parent', { identities: { fingerprints: [{ id: 'p1', finger: 'right-index' }, { id: 'p2', finger: 'left-thumb' }] } }],
  ['kid', { identities: { fingerprints: [{ id: 'k1', finger: 'left-thumb' }] } }],
]);
const config = () => ({ locks: { dance_party: ['parent', 'kid'] }, users: { admin: ['parent'] } });

function build(extra = {}) {
  let handler;
  let clock = 1000;
  const seen = [];
  const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn() };
  const relay = createIdentityRelay({
    identityChannel: {
      identityDetected: (p) => seen.push(p),
      emergencyCeremony: vi.fn(),
      onScan: (fn) => { handler = fn; },
    },
    userService: { getAllProfiles: () => profiles() },
    loadFitnessConfig: config,
    now: () => clock,
    logger,
    ...extra,
  });
  const touch = (uuid, scores) => handler({ modality: 'fingerprint', matched: !!uuid, uuid, ...(scores ? { scores } : {}) });
  return { relay, seen, logger, touch, wait: (ms) => { clock += ms; } };
}

describe('clear winner', () => {
  it('refuses a touch that scores nearly as well on another person', () => {
    const { touch, seen, logger } = build();
    touch('p1', [{ uuid: 'p1', score: 48 }, { uuid: 'k1', score: 41 }]);
    expect(seen.at(-1)).toMatchObject({ matched: false, userId: null });
    expect(logger.warn).toHaveBeenCalledWith('identity.ambiguous', expect.objectContaining({ scores: [{ userId: 'parent', score: 48 }, { userId: 'kid', score: 41 }] }));
  });

  it('accepts when the runner-up is the same person’s other finger', () => {
    const { touch, seen } = build();
    touch('p1', [{ uuid: 'p1', score: 48 }, { uuid: 'p2', score: 47 }, { uuid: 'k1', score: 12 }]);
    expect(seen.at(-1)).toMatchObject({ matched: true, userId: 'parent' });
  });

  it('records the scores with the detection', () => {
    const { touch, logger } = build();
    touch('k1', [{ uuid: 'k1', score: 120 }]);
    expect(logger.info).toHaveBeenCalledWith('identity.detected', expect.objectContaining({ userId: 'kid', scores: [{ userId: 'kid', score: 120 }] }));
  });

  it('records the near-misses of an unrecognized touch', () => {
    const { touch, logger } = build();
    touch(null, [{ uuid: 'k1', score: 31 }]);
    expect(logger.info).toHaveBeenCalledWith('identity.unrecognized', expect.objectContaining({ scores: [{ userId: 'kid', score: 31 }] }));
  });
});

describe('two touches for an admin', () => {
  const on = () => build({ requireAdminConfirm: true });

  it('grants nothing on the first touch and says a second is needed', () => {
    const { relay, touch, seen } = on();
    touch('p1');
    expect(seen.at(-1)).toMatchObject({ matched: true, userId: 'parent', confirmRequired: true, authz: { admin: false, locks: [] } });
    expect(relay.adminVerifiedWithin()).toBeNull();
    expect(relay.consumePendingDetection()).toBeNull();
  });

  it('grants on a second touch by the same admin, with either finger', () => {
    const { relay, touch, seen, wait } = on();
    touch('p1'); wait(3000); touch('p2');
    expect(seen.at(-1)).toMatchObject({ authz: { admin: true } });
    expect(seen.at(-1).confirmRequired).toBeUndefined();
    expect(relay.adminVerifiedWithin()).toMatchObject({ userId: 'parent' });
  });

  it('starts over when the second touch is too late', () => {
    const { touch, seen, wait } = on();
    touch('p1'); wait(16000); touch('p1');
    expect(seen.at(-1)).toMatchObject({ confirmRequired: true });
  });

  it('starts over when someone else touches in between', () => {
    for (const between of ['k1', null]) {
      const { touch, seen } = on();
      touch('p1'); touch(between); touch('p1');
      expect(seen.at(-1)).toMatchObject({ confirmRequired: true });
    }
  });

  it('only delivers a confirmed admin to backend consumers', () => {
    const { relay, touch } = on();
    const matched = vi.fn();
    relay.onMatched(matched);
    touch('p1');
    expect(matched).not.toHaveBeenCalled();
    touch('p1');
    expect(matched).toHaveBeenCalledTimes(1);
  });

  it('never asks a non-admin for a second touch', () => {
    const { touch, seen } = on();
    touch('k1');
    expect(seen.at(-1)).toMatchObject({ authz: { locks: ['dance_party'] } });
    expect(seen.at(-1).confirmRequired).toBeUndefined();
  });
});

// 2026-12-18: an admin trying to pick themselves in Reflex Ball needed two
// unbroken matches, and the pair that finally landed armed the emergency
// ceremony instead. While a pick window is open, a recognised admin is a pick.
describe('an admin at an open pick window', () => {
  const picking = (open = true) => {
    const built = build({ requireAdminConfirm: true });
    built.relay.onPickWindow(() => open);
    return built;
  };

  it('is picked on one touch, with no confirm step and no admin power', () => {
    const { relay, touch, seen } = picking();
    touch('p1');
    expect(seen.at(-1)).toMatchObject({ matched: true, userId: 'parent', pick: true, authz: { admin: false } });
    expect(seen.at(-1).confirmRequired).toBeUndefined();
    expect(relay.adminVerifiedWithin()).toBeNull();
    expect(relay.consumePendingDetection()).toBeNull();
  });

  it('a second touch is a pick again, never the emergency authority', () => {
    const { relay, touch, seen } = picking();
    touch('p1'); touch('p1');
    expect(seen.at(-1)).toMatchObject({ pick: true, authz: { admin: false } });
    expect(relay.consumePendingDetection()).toBeNull();
  });

  it('with the window closed the usual two-touch admin rules apply', () => {
    const { touch, seen } = picking(false);
    touch('p1');
    expect(seen.at(-1)).toMatchObject({ confirmRequired: true });
    expect(seen.at(-1).pick).toBeUndefined();
  });

  it('a pick is a legitimate scan: it never feeds the abuse counter', () => {
    const { touch, relay } = picking();
    const matched = vi.fn();
    relay.onMatched(matched);
    touch('p1');
    expect(matched).toHaveBeenCalledWith(expect.objectContaining({ userId: 'parent', admin: false, pick: true }));
  });

  it('a non-admin is unchanged', () => {
    const { touch, seen } = picking();
    touch('k1');
    expect(seen.at(-1)).toMatchObject({ authz: { locks: ['dance_party'] } });
    expect(seen.at(-1).pick).toBeUndefined();
  });
});
