import {describe, expect, it, vi} from 'vitest';
import {ShutdownService} from '../../3_applications/shutdown/ShutdownService.mjs';
import {createPortalInputLock} from '../../5_composition/modules/supervision.mjs';
import {DaysideAndroidInputLockAdapter} from './DaysideAndroidInputLockAdapter.mjs';

function fixture(provider) {
  const httpClient = { get: vi.fn(), post: vi.fn(), delete: vi.fn() };
  const configService = {
    getDeviceConfig: () => ({content_control: {provider, host:'portal.test', auth_ref:'android'}}),
    getHouseholdAuth: ref => ref === 'android' ? {portal:{token:'fixture'}} : null,
  };
  const actuator = createPortalInputLock({configService, deviceId:'portal', httpClient, logger:{}});
  return {actuator, httpClient};
}
describe('Portal input lock selection at startup', () => {
  it('sends ordered commands and timed shutdown reconciliation to Dayside Station Android', async () => {
    const {actuator,httpClient} = fixture('dayside-android');
    let revision = 0;
    httpClient.post.mockImplementation(async (url,body,config) => {
      expect(url).toBe('http://portal.test:8780/lockdown/input');
      expect(config.headers['X-Dayside-Token']).toBe('fixture');
      if ((body.revision ?? 0) < revision) return {status:409,data:{ok:false}};
      revision = body.revision ?? 0;
      return {data:{ok:true,inputReady:true,inputLocked:body.locked,revision}};
    });
    const until = Date.now()+60000;
    await actuator.setLockdown({locked:true,lockedUntil:new Date(until).toISOString()});
    expect(httpClient.post.mock.calls[0][1]).toEqual({locked:true,lockedUntil:until});
    for(const i of [11,11]) expect(await actuator.stop({commandRevision:i})).toEqual({ok:true,blocked:true,commandRevision:i});
    await expect(actuator.release({commandRevision:10})).rejects.toThrow();
    for(const i of [12,12]) expect(await actuator.release({commandRevision:i})).toEqual({ok:true,blocked:false,commandRevision:i});
  });
  it('carries the device refusal reason on the thrown error', async () => {
    const {actuator,httpClient} = fixture('dayside-android');
    httpClient.post.mockResolvedValue({status:409,data:{error:'input_unavailable',reason:'accessibility_unbound'}});
    const error = await actuator.setLockdown({locked:false}).catch(e => e);
    expect(error.code).toBe('NATIVE_LOCKDOWN_REJECTED');
    expect(error.detail).toContain('input_unavailable');
    expect(error.detail).toContain('accessibility_unbound');
  });
  it('reconciles shutdown and expiry', async () => {
    const {actuator,httpClient} = fixture('dayside-android');
    httpClient.post.mockImplementation(async (_,body) => ({data:{ok:true,inputReady:true,inputLocked:body.locked,revision:0}}));
    let state;
    const now = Date.now();
    const service = new ShutdownService({
      repo:{save:async value=>{state=value;},read:async()=>({state})},
      getPolicy:()=>({targets:['school:portal'],durationSeconds:60}),
      notifier:{publishState(){}}, portal:actuator, logger:{},
    });
    await service.activate({tagUid:'fixture',now});
    await service.reconcile(now+1000);
    expect((await service.diagnostics(now+1000)).enforcement.consumers[0]).toMatchObject({blocked:true,acknowledged:true});
    await service.reconcile(now+61000);
    expect((await service.diagnostics(now+61000)).enforcement.consumers[0]).toMatchObject({blocked:false,acknowledged:true});
    expect(httpClient.post).toHaveBeenCalledTimes(3);
  });
  it('requires evidence of the bound filter and matching revision', async () => {
    const {actuator,httpClient} = fixture('dayside-android');
    for(const data of [{inputReady:false,inputLocked:true,revision:11},{inputReady:true,inputLocked:true,revision:10},{inputReady:true,inputLocked:false,revision:11}]) {
      httpClient.post.mockResolvedValue({data:{ok:true,...data}});
      await expect(actuator.stop({commandRevision:11})).rejects.toThrow();
    }
    httpClient.post.mockRejectedValue(new Error('offline'));
    await expect(actuator.stop({commandRevision:11})).rejects.toThrow();
    httpClient.get.mockResolvedValue({data:{ok:true,locked:true,inputLock:{inputReady:false}}});
    expect((await actuator.probe()).capabilities).toEqual([]);
    httpClient.get.mockResolvedValue({data:{ok:true,inputLock:{inputReady:true,inputLocked:false,revision:12}}});
    expect(await actuator.probe()).toEqual({capabilities:['input-lock'],locked:false,commandRevision:12});
  });
  it.each(['UNREACHABLE','TIMEOUT'])('keeps the transport code %s of a request that got no answer', async code => {
    const adapter = new DaysideAndroidInputLockAdapter({post: async () => ({ok:false, code, error:'socket hang up'})});
    await expect(adapter.release({})).rejects.toMatchObject({code, contacted:false});
  });
  it('reports a refusal with a status as rejected', async () => {
    const adapter = new DaysideAndroidInputLockAdapter({post: async () => ({ok:false, code:'AUTH_REJECTED', status:401})});
    await expect(adapter.release({})).rejects.toMatchObject({code:'NATIVE_LOCKDOWN_REJECTED', contacted:true});
  });
  it.each(['unsupported-provider','websocket',undefined])('reports provider %s unavailable without contacting the device', async provider => {
    const {actuator,httpClient} = fixture(provider);
    expect(await actuator.stop({commandRevision:11})).toMatchObject({ok:false,code:'CAPABILITY_UNAVAILABLE'});
    expect(await actuator.release({commandRevision:12})).toMatchObject({ok:false,code:'CAPABILITY_UNAVAILABLE'});
    expect((await actuator.probe()).capabilities).toEqual([]);
    expect(httpClient.get).not.toHaveBeenCalled();
    expect(httpClient.post).not.toHaveBeenCalled();
  });
});

it('activates an existing Portal input lock after live enrollment', async () => {
  let stored, snapshot;
  const configService = {
    getDeviceConfig: () => ({content_control: {provider:'dayside-android', host:'portal.test', auth_ref:'android'}}),
    getHouseholdAuth: () => snapshot,
    refreshHouseholdAuth: vi.fn(async () => { snapshot = stored; }),
  };
  const httpClient = {
    get: vi.fn(), delete: vi.fn(),
    post: vi.fn(async () => ({data:{ok:true,inputReady:true,inputLocked:true,revision:1}})),
  };
  const actuator = createPortalInputLock({configService, deviceId:'portal', householdId:'test', httpClient, logger:{}});
  await expect(actuator.stop({commandRevision:1})).rejects.toMatchObject({contacted:false});
  expect(httpClient.post).not.toHaveBeenCalled();
  stored = {portal:{controlToken:'control',recoveryToken:'recovery'}};
  await expect(actuator.stop({commandRevision:1})).resolves.toMatchObject({ok:true});
  expect(configService.refreshHouseholdAuth).toHaveBeenCalledWith('android', 'test');
  expect(httpClient.post.mock.calls[0][2].headers['X-Dayside-Token']).toBe('control');
});
