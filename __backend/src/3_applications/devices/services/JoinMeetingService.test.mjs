import { expect, it, vi } from 'vitest';
import { JoinMeetingService } from './JoinMeetingService.mjs';
import { DispatchIdempotencyService } from './DispatchIdempotencyService.mjs';

it.each(['on','busy','revoked','offline','unknown','lost'])('guards simultaneous launches through wake (%s)', async outcome => {
  let resume;
  const waking = new Promise(resolve => { resume = resolve; });
  let power = 'off', busy = false, granted = true;
  const powerOn = vi.fn().mockResolvedValue({kind:'ok'});
  const openZoom = vi.fn(async () => {
    if (outcome === 'lost') throw Error('pwd=sentinel');
    return {status:'launched',observedInFront:null};
  });
  const service = new JoinMeetingService({fleet:{powerOn},launcher:{openZoom},
    idempotency:new DispatchIdempotencyService({clock:Date}),
    inspect:async () => ({allowed:true,busy,power,wakeable:true}),waitReady:() => waking});
  const req = {deviceId:'room',principalId:'actor',dispatchId:crypto.randomUUID(),
    url:'https://zoom.us/j/123456789?pwd=sentinel',authorize:async () => granted};
  const first = service.join(req);
  await vi.waitFor(() => expect(powerOn).toHaveBeenCalledTimes(1));
  const second = service.join(req);
  expect((await service.join({...req,dispatchId:crypto.randomUUID()})).status).toBe('busy');
  power = ['offline','unknown'].includes(outcome) ? outcome : 'on';
  busy = outcome === 'busy';
  granted = outcome !== 'revoked';
  resume(true);
  const receipt = await first;
  expect(await second).toEqual(receipt);
  expect(openZoom).toHaveBeenCalledTimes(['on','lost'].includes(outcome) ? 1 : 0);
  if (outcome === 'lost') expect(receipt.status).toBe('unconfirmed');
  expect(JSON.stringify(receipt)).not.toContain('sentinel');
  granted = false;
  expect((await service.join(req)).status).toBe('forbidden');
});
