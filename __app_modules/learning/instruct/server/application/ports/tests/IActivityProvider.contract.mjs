import { expect } from 'vitest';

export const activityContract = {
  async 'validates the activity and returns a live handle with disposable observation'(make) {
    const { provider, config, mode } = make();
    expect(await provider.validate(config, mode)).toBe(true);
    const handle = await provider.open({ slotId: 'sample', config, mode }, { participantId: 'sam', actorId: 'adult', endpointId: 'local' });
    expect(handle).toBeTruthy();
    const stop = await provider.observe({}, handle, () => {});
    expect(stop).toBeTypeOf('function');
    stop();
    await provider.close(handle);
  },
  async 'returns a stable receipt for a retried command'(make) {
    const { provider, config, mode } = make();
    const handle = await provider.open({ slotId: 'sample', config, mode }, { participantId: 'sam', actorId: 'adult', endpointId: 'local' });
    const command = { action: 'start', idempotencyKey: 'test:one', cursor: { activity: 0, cue: 0 } };
    const receipt = await provider.dispatch(handle, command);
    expect(receipt).toBeTypeOf('object');
    expect(await provider.dispatch(handle, command)).toEqual(receipt);
    await provider.close(handle);
  },
};
