import {EventEmitter} from 'node:events';
import {describe,it,expect,vi} from 'vitest';
import {startAmbienceReceiver} from './ambienceReceiverLifecycle.mjs';
describe('ambience receiver lifecycle',()=>{
  it('waits for HTTP listening and exposes completion of delayed shutdown',async()=>{
    const server=new EventEmitter(), signals=new EventEmitter();let resolveStop;
    const receiver={start:vi.fn(),stop:vi.fn(()=>new Promise(resolve=>{resolveStop=resolve;}))};
    const lifecycle=await startAmbienceReceiver({server,signals,createReceiver:()=>receiver});
    expect(receiver.start).not.toHaveBeenCalled();server.emit('listening');expect(receiver.start).toHaveBeenCalledOnce();
    server.emit('close');await Promise.resolve();let done=false;lifecycle.stopped().then(()=>{done=true;});await Promise.resolve();expect(done).toBe(false);
    resolveStop();await lifecycle.stopped();expect(done).toBe(true);
    signals.emit('SIGTERM');expect(receiver.stop).toHaveBeenCalledOnce();expect(signals.listenerCount('SIGTERM')).toBe(0);
  });
  it('does not create a receiver when HTTP bind fails',async()=>{
    const server=new EventEmitter(), signals=new EventEmitter(), createReceiver=vi.fn();
    server.on('error',()=>{});
    const lifecycle=await startAmbienceReceiver({server,signals,createReceiver});
    server.emit('error',new Error('EADDRINUSE'));await lifecycle.stopped();
    expect(createReceiver).not.toHaveBeenCalled();expect(signals.listenerCount('SIGTERM')).toBe(0);expect(server.listenerCount('listening')).toBe(0);
  });
  it('cleans a receiver whose start throws',async()=>{
    const server=new EventEmitter(), signals=new EventEmitter();
    const receiver={start:()=>{throw new Error('connect failed');},stop:vi.fn(async()=>{})};
    const logger={warn:vi.fn()};
    const lifecycle=await startAmbienceReceiver({server,signals,createReceiver:()=>receiver,logger});
    server.emit('listening');await lifecycle.stopped();
    expect(receiver.stop).toHaveBeenCalledOnce();expect(signals.listenerCount('SIGTERM')).toBe(0);
    expect(logger.warn).toHaveBeenCalled();
  });
});
