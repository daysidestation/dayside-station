import { describe, it, expect, vi } from 'vitest';
import { WakeAndLoadService } from './WakeAndLoadService.mjs';
import { testApplicationRuntime } from '../../../../../tests/_lib/applicationRuntime.mjs';

describe('guarded ambience delivery', () => {
  it('gives an ordinary load priority while ambience is preparing', async () => {
    let release;
    let entered;
    const inPrepare = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    let calls = 0;
    const sends = [];
    const device = {
      hasCapability: () => false,
      prepareForContent: vi.fn(async () => {
        if (++calls === 1) { entered(); await gate; }
        return { ok: true, coldRestart: true };
      }),
      loadContent: vi.fn(async (_path, query) => { sends.push(query); return { ok: true }; }),
    };
    const logger = { debug() {}, info() {}, warn() {}, error() {} };
    const svc = new WakeAndLoadService({ ...testApplicationRuntime(), contentRequiresCamera: () => false,
      deviceService: { get: () => device }, readinessPolicy: { isReady: async () => ({ ready: true }) }, logger });
    const ambient = svc.execute('tv', { display: 'art:quiet' }, { guardAmbience: () => true, dispatchId: 'a', deferredRetry: false });
    await inPrepare;
    const ordinary = svc.execute('tv', { play: 'plex:42' }, { dispatchId: 'b', deferredRetry: false });
    release();
    expect((await ambient).ok).toBe(false);
    expect((await ordinary).ok).toBe(true);
    expect(sends.filter(query => query.display)).toHaveLength(0);
    expect(sends.filter(query => query.play === 'plex:42')).toHaveLength(1);
  });
  it('does not deliver when the guard rejects before admission', async () => {
    const deviceService = { get: vi.fn() };
    const logger = { debug() {}, info() {}, warn() {}, error() {} };
    const svc = new WakeAndLoadService({ ...testApplicationRuntime(), contentRequiresCamera: () => false,
      deviceService, readinessPolicy: {}, logger });
    expect(await svc.execute('tv', { display: 'art:quiet' }, { guardAmbience: () => false })).toMatchObject({ ok: false });
    expect(deviceService.get).not.toHaveBeenCalled();
  });
  it('does not retry an uncertain URL delivery', async () => {
    const device = { hasCapability: () => false,
      prepareForContent: vi.fn().mockResolvedValue({ ok: true, coldRestart: true }),
      loadContent: vi.fn().mockResolvedValue({ ok: false, error: 'timeout' }) };
    const logger = { debug() {}, info() {}, warn() {}, error() {} };
    const svc = new WakeAndLoadService({ ...testApplicationRuntime(), contentRequiresCamera: () => false,
      deviceService: { get: () => device }, readinessPolicy: { isReady: async () => ({ ready: true }) },
      screenGateway: { publishProgress() {}, awaitCommandAck: () => Promise.resolve({ok:false}) }, logger });
    expect(await svc.execute('tv', { display: 'art:quiet' }, { guardAmbience: () => true, deferredRetry: false })).toMatchObject({ ok: false });
    expect(device.loadContent).toHaveBeenCalledTimes(1);
  });

  it('sends a warm display envelope and does not reload the page', async () => {
    const device = { hasCapability: () => false,
      prepareForContent: vi.fn().mockResolvedValue({ok:true,coldRestart:false}), loadContent:vi.fn() };
    const gateway = { publishProgress: vi.fn(), screenSubscriberCount:()=>1, buildCommand: vi.fn(x=>x), publishScreenCommand:vi.fn(),
      awaitCommandAck:vi.fn().mockResolvedValue({ok:true}) };
    const logger = { debug() {}, info() {}, warn() {}, error() {} };
    const svc = new WakeAndLoadService({ ...testApplicationRuntime(), contentRequiresCamera:()=>false,
      deviceService:{get:()=>device},readinessPolicy:{isReady:async()=>({ready:true})},screenGateway:gateway,logger });
    expect(await svc.execute('tv',{display:'art:quiet'},{guardAmbience:()=>true,dispatchId:'scene',deferredRetry:false})).toMatchObject({ok:true,dispatchId:'scene'});
    expect(gateway.publishScreenCommand).toHaveBeenCalledWith('tv',expect.objectContaining({command:'display',commandId:'scene',params:{contentId:'art:quiet'}}));
    expect(device.loadContent).not.toHaveBeenCalled();
    // A picture never plays, so its arrival is the last word on the start.
    expect(gateway.publishProgress.mock.calls.at(-1)[0]).toMatchObject({ step: 'load', status: 'done', final: true });
  });
  it('fails a cold display when its mount acknowledgement times out', async () => {
    const device = {hasCapability:()=>false,prepareForContent:async()=>({ok:true,coldRestart:true}),loadContent:vi.fn().mockResolvedValue({ok:true})};
    const gateway = {publishProgress() {},awaitCommandAck:vi.fn().mockResolvedValue({ok:false,error:'timeout'})};
    const logger = {debug(){},info(){},warn(){},error(){}};
    const svc = new WakeAndLoadService({...testApplicationRuntime(),contentRequiresCamera:()=>false,
      deviceService:{get:()=>device},readinessPolicy:{isReady:async()=>({ready:true})},screenGateway:gateway,logger});
    expect(await svc.execute('tv',{display:'art:quiet'},{guardAmbience:()=>true,dispatchId:'scene',deferredRetry:false})).toMatchObject({ok:false,failedStep:'load'});
    expect(device.loadContent).toHaveBeenCalledTimes(1);
  });

  it('sends the cold Showtime queue with an explicit correlated play-now operation', async () => {
    const device={hasCapability:()=>false,prepareForContent:async()=>({ok:true,coldRestart:true}),loadContent:vi.fn().mockResolvedValue({ok:true})};
    const gateway={publishProgress(){},awaitCommandAck:vi.fn().mockResolvedValue({ok:true})};
    const logger={debug(){},info(){},warn(){},error(){}};
    const svc=new WakeAndLoadService({...testApplicationRuntime(),contentRequiresCamera:()=>false,
      deviceService:{get:()=>device},readinessPolicy:{isReady:async()=>({ready:true})},screenGateway:gateway,logger});
    expect(await svc.execute('tv',{queue:'query:ambient-general'},{guardAmbience:()=>true,dispatchId:'cold-show',deferredRetry:false})).toMatchObject({ok:true});
    expect(device.loadContent).toHaveBeenCalledWith(expect.any(String),expect.objectContaining({queue:'query:ambient-general',op:'play-now',dispatchId:'cold-show'}),expect.any(Object));
  });

});
