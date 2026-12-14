import { describe, it, expect, vi } from 'vitest';
import { MediaPolicyInterceptor } from './MediaPolicyInterceptor.mjs';

const silent = { info() {}, warn() {}, error() {} };
const response = (contentId = 'plex:42', phoneContentSource = 'direct', location = 'toy-room-phone') =>
  ({ kind: 'content', location, target: 'speaker-grey', expression: { contentId }, phoneContentSource });
const ITEM = { source: 'plex', ratingKey: '42', librarySectionID: '7', title: 'Sing-Along' };

const make = ({ reader = {}, lookupItem = async () => ITEM, lookupShortcut, gate = null } = {}) =>
  new MediaPolicyInterceptor({ readerFor: () => reader, lookupItem, lookupShortcut, gate, logger: silent });

describe('MediaPolicyInterceptor', () => {
  it('leaves content that did not come from a phone dial alone', async () => {
    const lookupItem = vi.fn();
    expect(await make({ lookupItem }).claim(response('plex:42', null))).toBeNull();
    expect(lookupItem).not.toHaveBeenCalled();
  });

  it('refuses a dialed item that does not exist, before anything wakes', async () => {
    const r = await make({ lookupItem: async () => null }).claim(response('plex:911'));
    expect(r).toMatchObject({ claimed: true, refused: true, reason: 'not_found', ok: false });
  });

  it('lets an existing dialed item through when no policy is set, and marks it found', async () => {
    const found = vi.fn();
    expect(await make().claim(response(), found)).toBeNull();
    expect(found).toHaveBeenCalledOnce();
  });

  it('fails closed when the source cannot be asked or the lookup throws', async () => {
    expect((await make({ lookupItem: async () => undefined }).claim(response())).reason).toBe('cannot_check');
    expect((await make({ lookupItem: async () => { throw new Error('plex down'); } }).claim(response())).reason).toBe('lookup_failed');
  });

  it('applies the policy: allow passes, deny is refused', async () => {
    const reader = { media_policy: { plex: { auto_approved_libraries: [7] } } };
    const allow = { decide: vi.fn(async () => ({ effect: 'allow', reason: 'library' })) };
    expect(await make({ reader, gate: allow }).claim(response())).toBeNull();
    expect(allow.decide).toHaveBeenCalledWith(ITEM, reader.media_policy);
    const deny = { decide: async () => ({ effect: 'deny', reason: 'not_in_policy' }) };
    expect(await make({ reader, gate: deny }).claim(response())).toMatchObject({ refused: true, reason: 'not_allowed' });
  });

  it('refuses when a policy is declared but no gate is wired, or the gate throws', async () => {
    const reader = { media_policy: { auto_approved_libraries: [7] } };
    expect((await make({ reader }).claim(response())).reason).toBe('no_policy_gate');
    const broken = { decide: async () => { throw new Error('boom'); } };
    expect((await make({ reader, gate: broken }).claim(response())).reason).toBe('policy_failed');
  });

  it('trusts a listed code: no direct lookup and no policy', async () => {
    const lookupItem = vi.fn(async () => undefined);
    const gate = { decide: vi.fn() };
    const reader = { media_policy: { plex: { auto_approved_libraries: [7] } } };
    expect(await make({ reader, lookupItem, gate }).claim(response('abs:7f3c-uuid', 'shared'))).toBeNull();
    expect(await make({ reader, lookupItem, gate }).claim(response('abs:7f3c-uuid', 'reader'))).toBeNull();
    expect(lookupItem).not.toHaveBeenCalled();
    expect(gate.decide).not.toHaveBeenCalled();
  });

  it('checks that a listed code exists when the handset waits for a content-found cue', async () => {
    const found = vi.fn();
    const missing = make({ lookupShortcut: async () => null });
    expect(await missing.claim(response('plex:911', 'reader'), found)).toMatchObject({ refused: true, reason: 'not_found' });
    expect(found).not.toHaveBeenCalled();
    expect(await make({ lookupShortcut: async () => ITEM }).claim(response('plex:42', 'reader'), found)).toBeNull();
    expect(found).toHaveBeenCalledOnce();
  });
});
