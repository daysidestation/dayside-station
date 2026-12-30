import { describe, it, expect } from 'vitest';
import { gatekeeperStrategies } from "../../../../__capabilities/device-dispatch/server/application/guards/gatekeeperStrategies.mjs";

describe('gatekeeperStrategies', () => {
  it('returns [] (approve) when no policy configured', () => {
    expect(gatekeeperStrategies({})).toEqual([]);
    expect(gatekeeperStrategies({ authorize: { policy: 'auto-approve' } })).toEqual([]);
  });

  it('returns [] (approve) for undefined locationConfig', () => {
    expect(gatekeeperStrategies()).toEqual([]);
  });

  it('refuses a policy it does not know', () => {
    const [strategy] = gatekeeperStrategies({ authorize: { policy: 'rate-limit' } });
    expect(strategy.evaluate()).toMatchObject({ approved: false });
  });
});
