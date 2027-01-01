import { expect, it } from 'vitest';
import { contentRequiresCamera } from '../../../5_composition/policies/contentRequiresCamera.mjs';
import { WakeAndLoadService } from './WakeAndLoadService.mjs';
import { testApplicationRuntime } from '../../../../../tests/_lib/applicationRuntime.mjs';

const quiet = { debug() {}, info() {}, warn() {}, error() {} };

it('says which device has a load under way, until it is over', async () => {
  let finish;
  const service = new WakeAndLoadService({ contentRequiresCamera, ...testApplicationRuntime(), logger: quiet,
    deviceService: { get: () => ({ id: 'one', type: 'speaker' }) },
    readinessPolicy: { isReady: async () => ({ ready: true }) },
    hubSpeakerLoad: { owns: () => true, load: () => new Promise((_done, fail) => { finish = () => fail(new Error('gone')); }) },
  });
  expect(service.isLoading('one')).toBe(false);
  const load = service.execute('one', { queue: 'plex:1' }, { dispatchId: 'a' }).catch(() => {});
  await expect.poll(() => Boolean(finish)).toBe(true);
  expect(service.isLoading('one')).toBe(true);
  expect(service.isLoading('two')).toBe(false);
  finish();
  await load;
  expect(service.isLoading('one')).toBe(false);
});
