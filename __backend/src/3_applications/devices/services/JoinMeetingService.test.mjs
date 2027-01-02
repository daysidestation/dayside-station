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

function awakeRoom() {
  const keepOn = vi.fn();
  const inspect = vi.fn().mockResolvedValue({ allowed: true, busy: false, power: 'on' });
  const openZoom = vi.fn().mockResolvedValue({status: 'launched', observedInFront: null});
  const service = new JoinMeetingService({inspect, launcher: {openZoom},
    fleet: {powerOn: async () => ({kind:'ok'}), keepOn},
    idempotency: new DispatchIdempotencyService({clock: Date})});
  const request = {deviceId:'room', principalId:'actor', dispatchId:crypto.randomUUID(),
    url:'https://zoom.us/j/123456789', authorize:async () => true};
  return {service, request, inspect, openZoom, keepOn};
}

it('reports a busy room discovered by the production wake poll', async () => {
  const {service, request, inspect, openZoom} = awakeRoom();
  inspect.mockResolvedValueOnce({allowed:true, busy:false, power:'off', wakeable:true})
    .mockResolvedValueOnce({allowed:true, busy:true, power:'on'});
  expect((await service.join(request)).status).toBe('busy');
  expect(openZoom).not.toHaveBeenCalled();
});

it('returns conflict receipts to both simultaneous replays with a changed URL', async () => {
  const {service, request, openZoom} = awakeRoom();
  expect((await service.join(request)).status).toBe('launched');
  const changed = {...request, url:'https://zoom.us/j/987654321'};
  const expected = {status:'conflict', dispatchId:request.dispatchId};
  expect(await Promise.all([service.join(changed), service.join(changed)])).toEqual([expected, expected]);
  expect(openZoom).toHaveBeenCalledTimes(1);
});

it('keeps a display on that is already on', async () => {
  const {service, request, inspect, keepOn} = awakeRoom();
  inspect.mockResolvedValue({allowed:true, busy:false, power:'on', displayId:'panel'});
  expect((await service.join(request)).status).toBe('launched');
  expect(keepOn.mock.calls).toEqual([['room', 'panel']]);
});

it('rejects a non-string dispatch ID before inspection', async () => {
  const {service, request, inspect} = awakeRoom();
  expect(await service.join({...request, dispatchId:[request.dispatchId]})).toEqual({status:'invalid'});
  expect(inspect).not.toHaveBeenCalled();
});

it('fingerprints the normalized Zoom href including the query', async () => {
  const { service, request } = awakeRoom();
  const run = vi.spyOn(service.idempotency, 'runWithIdempotency');
  await service.join({ ...request, url: 'https://ZOOM.US:443/j/123456789?pwd=example' });
  expect(run.mock.calls[0][1].fingerprint).toBe('267f22c50418f10acb038f4e9403ee544ee68d9ddcfcbb5c19b9f7f936923ac2');
});

it('gives up on a display that never wakes, on the injected clock (C03.7)', async () => {
  let now = 0;
  const queue = [];
  const timers = {
    set: (fn, ms) => { const entry = { fn, at: now + ms }; queue.push(entry); return entry; },
    clear: entry => { const at = queue.indexOf(entry); if (at >= 0) queue.splice(at, 1); },
  };
  const openZoom = vi.fn();
  const service = new JoinMeetingService({ now: () => now, timers, launcher: { openZoom },
    fleet: { powerOn: async () => ({ kind: 'ok' }) }, idempotency: new DispatchIdempotencyService({ clock: Date }),
    inspect: async () => ({ allowed: true, busy: false, power: 'off', wakeable: true }) });
  let receipt;
  void service.join({ deviceId: 'room', principalId: 'actor', dispatchId: crypto.randomUUID(),
    url: 'https://zoom.us/j/123456789', authorize: async () => true }).then(value => { receipt = value; });
  for (let step = 0; step < 200 && !receipt; step += 1) {
    await new Promise(resolve => { setImmediate(resolve); });
    const next = [...queue].sort((a, b) => a.at - b.at)[0];
    if (next) { queue.splice(queue.indexOf(next), 1); now = next.at; next.fn(); }
  }
  expect(receipt).toMatchObject({ status: 'unavailable' });
  expect(now).toBe(45_000);
  expect(openZoom).not.toHaveBeenCalled();
});
