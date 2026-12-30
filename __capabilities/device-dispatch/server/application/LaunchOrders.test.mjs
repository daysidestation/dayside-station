import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LaunchOrders } from './LaunchOrders.mjs';

const wanted = { deviceId: 'den-tablet', contentId: 'retroarch:gb/sample-game' };

describe('LaunchOrders', () => {
  const build = () => {
    const time = { now: 1000 };
    return { time, orders: new LaunchOrders({ newId: randomUUID, clock: () => time.now }) };
  };

  it('names the sender once, for the ordered device and title', () => {
    const { orders } = build();
    const id = orders.mint({ ...wanted, senderId: 'adult-a' });
    expect(orders.redeem({ id, ...wanted })).toBe('adult-a');
    expect(orders.redeem({ id, ...wanted })).toBeNull();
  });

  it.each([['another device', { deviceId: 'hall-tablet' }], ['another title', { contentId: 'retroarch:gb/other-game' }]])(
    'answers nobody for %s, and keeps the order for its own', (_case, other) => {
      const { orders } = build();
      const id = orders.mint({ ...wanted, senderId: 'adult-a' });
      expect(orders.redeem({ id, ...wanted, ...other })).toBeNull();
      expect(orders.redeem({ id, ...wanted })).toBe('adult-a');
    });

  it('ends after a minute', () => {
    const { orders, time } = build();
    const [first, second] = [0, 1].map(() => orders.mint({ ...wanted, senderId: 'adult-a' }));
    expect(first).not.toBe(second);
    time.now += 59_000;
    expect(orders.redeem({ id: first, ...wanted })).toBe('adult-a');
    time.now += 1_000;
    expect(orders.redeem({ id: second, ...wanted })).toBeNull();
  });

  it('keeps at most a hundred, the newest', () => {
    const { orders } = build();
    const ids = Array.from({ length: 101 }, () => orders.mint({ ...wanted, senderId: 'adult-a' }));
    expect(orders.redeem({ id: ids[0], ...wanted })).toBeNull();
    expect(orders.redeem({ id: ids[1], ...wanted })).toBe('adult-a');
    expect(orders.redeem({ id: ids[100], ...wanted })).toBe('adult-a');
  });

  it('answers nobody for an id it never gave out', () => {
    for (const id of ['made-up', '', undefined, null]) expect(build().orders.redeem({ id, ...wanted })).toBeNull();
  });
});
