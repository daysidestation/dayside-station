import { describe, it, expect, beforeEach, vi } from 'vitest';
import { RewardScanIntents } from './RewardScanIntents.mjs';

describe('RewardScanIntents', () => {
  let t, clock, logger, intents;
  beforeEach(() => {
    t = 1_000_000;
    clock = { now: () => t };
    logger = { info: vi.fn(), warn: vi.fn() };
    intents = new RewardScanIntents({ clock, logger });
  });

  it('verifies the right child, rejects others, single use', () => {
    const { intentId } = intents.open({ householdId: 'h', childId: 'child-a' });
    expect(intents.consume({ intentId, childId: 'child-a' })).toBe(false);
    expect(intents.onMatched({ userId: 'child-b', at: t })).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith('fitness.reward_episode.scan_wrong_child', { expected: ['child-a'], scanned: 'child-b' });
    expect(intents.consume({ intentId, childId: 'child-a' })).toBe(false);
    expect(intents.onMatched({ userId: 'child-a', at: t })).toBe(true);
    expect(logger.info).toHaveBeenCalledWith('fitness.reward_episode.scan_verified', { childId: 'child-a' });
    expect(intents.consume({ intentId, childId: 'child-b' })).toBe(false);
    expect(intents.consume({ intentId, childId: 'child-a' })).toBe(true);
    expect(intents.consume({ intentId, childId: 'child-a' })).toBe(false);
    expect(intents.onMatched({ userId: 'child-a', at: t })).toBe(false);
  });

  it('expires unverified intents after ttl', () => {
    const { intentId, expiresAt } = intents.open({ householdId: 'h', childId: 'child-a' });
    expect(expiresAt).toBe(t + 60_000);
    t += 61_000;
    expect(intents.onMatched({ userId: 'child-a', at: t })).toBe(false);
    expect(intents.consume({ intentId, childId: 'child-a' })).toBe(false);
  });

  it('verified intent keeps matching rescans and expires after verifiedTtl', () => {
    const { intentId } = intents.open({ householdId: 'h', childId: 'child-a' });
    intents.onMatched({ userId: 'child-a', at: t });
    t += 30_000;
    expect(intents.onMatched({ userId: 'child-a', at: t })).toBe(true);
    t += 121_000;
    expect(intents.consume({ intentId, childId: 'child-a' })).toBe(false);
    expect(intents.onMatched({ userId: 'child-a', at: t })).toBe(false);
  });

  it('open replaces an existing intent for the same child', () => {
    const first = intents.open({ householdId: 'h', childId: 'child-a' });
    intents.onMatched({ userId: 'child-a', at: t });
    const second = intents.open({ householdId: 'h', childId: 'child-a' });
    expect(second.intentId).not.toBe(first.intentId);
    expect(intents.consume({ intentId: first.intentId, childId: 'child-a' })).toBe(false);
    expect(intents.consume({ intentId: second.intentId, childId: 'child-a' })).toBe(false);
  });

  it('caps open intents at 64, evicting the oldest', () => {
    const first = intents.open({ householdId: 'h', childId: 'c0' });
    intents.onMatched({ userId: 'c0', at: t });
    for (let i = 1; i <= 64; i++) intents.open({ householdId: 'h', childId: `c${i}` });
    expect(intents.consume({ intentId: first.intentId, childId: 'c0' })).toBe(false);
    expect(intents.onMatched({ userId: 'c64', at: t })).toBe(true);
  });
});
