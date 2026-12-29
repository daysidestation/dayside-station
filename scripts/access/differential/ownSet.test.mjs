import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { exitCode } from './compare.mjs';
import { requestTag, reviewVerdict } from './verdicts.mjs';
import { compareOwnSet, countAttempts, displayMarker, measureOwnSet, readOwnSet, setExitCode, withMeasuredServer } from './ownSet.mjs';
import { requests as main } from './requests.mjs';
import { requests as targets } from './targets.mjs';
import { CALLERS } from './callers.mjs';

const { guard } = createRequire(import.meta.url)('./outbound.cjs');
const settled = () => new Promise(done => setImmediate(done));

describe('a set of its own', () => {
  const row = { id: 'one', as: 'member', method: 'GET', path: '/sample' };
  it.each([
    ['nothing', undefined], ['no requests', {}], ['an empty list', { requests: [] }], ['requests that are no list', { requests: { row } }],
    ['the same id twice', { requests: [row, row] }], ['an unknown caller', { requests: [{ ...row, as: 'nobody-known' }] }],
    ['no path', { requests: [{ ...row, path: undefined }] }], ['a prepare that cannot be called', { requests: [row], prepare: true }],
  ])('stops the run for %s', (_name, module) => {
    expect(() => readOwnSet(module, CALLERS)).toThrow('--set: ');
  });

  it('holds the reads of the main set that found nothing, for the same callers, under names of their own', () => {
    expect(readOwnSet({ requests: targets }, CALLERS).requests).toHaveLength(11);
    const askedBy = (rows, path) => rows.filter(row => row.path.startsWith(path)).map(row => row.as).sort();
    expect(askedBy(targets, '/gaming/assets/')).toEqual(askedBy(main, '/gaming/assets/'));
    expect(targets.every(target => target.method === 'GET')).toBe(true);
    const names = new Set(main.map(request => request.id));
    expect(targets.filter(target => names.has(target.id))).toEqual([]);
  });
});

describe('admission in a set of its own', () => {
  const row = { id: 'one', method: 'GET', path: '/sample' };
  const compareAnswers = (legacyStatus, enforcingStatus, effect = 'allow') => {
    const observed = { app: requestTag(row), effect, reason: 'sample' };
    const verdict = reviewVerdict(row, legacyStatus, observed);
    return compareOwnSet({
      legacy: [{ id: row.id, status: legacyStatus, verdict: verdict.effect, reason: verdict.reason }],
      enforcing: [{ id: row.id, status: enforcingStatus }],
    });
  };

  it.each([
    ['Warn redirect', 302, 200], ['scoped redirect', 200, 302], ['scoped cache response', 200, 304],
    ['informational Warn response', 100, 200], ['informational scoped response', 200, 100],
  ])('reports the %s as inconclusive even with a matching allow', (_name, legacyStatus, enforcingStatus) => {
    const result = compareAnswers(legacyStatus, enforcingStatus);
    expect(result).toEqual({ agree: 0, differences: [
      { id: 'one', kind: 'other', legacyStatus, enforcingStatus, verdict: 'allow', reason: 'sample', known: false },
    ] });
    expect(exitCode(result)).toBe(1);
  });

  it.each([[201, 'allow', 204], [200, 'refuse', 401], [200, 'refuse', 403]])(
    'accepts a Warn %i with %s and a scoped %i', (legacyStatus, effect, enforcingStatus) => {
      expect(compareAnswers(legacyStatus, enforcingStatus, effect)).toEqual({ agree: 1, differences: [] });
    },
  );
});

describe('the guard, on stand-ins for the sockets', () => {
  function install(display) {
    const called = { tcp: vi.fn(), udp: vi.fn(), program: vi.fn() };
    class Tcp { connect(...args) { called.tcp(...args); return this; } destroy = vi.fn(); }
    class Udp { send(...args) { called.udp(...args); } connect(...args) { called.udp(...args); } emit = vi.fn(); }
    class ChildProcess { spawn(...args) { called.program(...args); } }
    class Server extends EventEmitter {
      listening = false;
      address() { return this.bound; }
      listen(bound) {
        this.bound = bound;
        this.listening = true;
        this.emit('listening');
      }
    }
    const childProcess = { ChildProcess, spawnSync: called.program, execFileSync: called.program, execSync: called.program };
    const noted = [];
    guard({ net: { Socket: Tcp, Server }, dgram: { Socket: Udp }, childProcess, note: kind => noted.push(kind), display });
    return { called, noted, childProcess, Server, tcp: new Tcp(), udp: new Udp() };
  }

  it.each([[[{ host: 'elsewhere.invalid', port: 443 }]], [[443, 'elsewhere.invalid']], [[[{ host: '192.0.2.1', port: 80 }, null]]],
    [[{ host: '127.0.0.1.elsewhere.invalid', port: 80 }]]])('refuses a connection to another machine: %j', async args => {
    const { called, noted, tcp } = install();
    tcp.connect(...args);
    await settled();
    expect(called.tcp).not.toHaveBeenCalled();
    expect(tcp.destroy).toHaveBeenCalledWith(expect.objectContaining({ code: 'ECONNREFUSED' }));
    expect(noted).toEqual(['tcp']);
  });

  it.each([[[{ host: '127.0.0.1', port: 80 }]], [[80]], [[80, 'localhost']], [['/run/sample.sock']], [[{ path: '/run/sample.sock' }]], [[[{ host: '::1', port: 80 }, null]]]])(
    'leaves a connection on this machine alone: %j', args => {
      const { called, noted, tcp } = install();
      tcp.connect(...args);
      expect(called.tcp).toHaveBeenCalledWith(...args);
      expect(noted).toEqual([]);
    });

  it('lets no UDP packet out, connected first or not, and says so to whoever sent it', async () => {
    const { called, noted, udp } = install();
    const done = vi.fn();
    udp.connect(53, '192.0.2.1');
    udp.send('sample', done);
    udp.send('sample', 53, '127.0.0.1', done);
    await settled();
    expect(called.udp).not.toHaveBeenCalled();
    expect(done).toHaveBeenCalledTimes(2);
    expect(done).toHaveBeenCalledWith(expect.objectContaining({ code: 'ECONNREFUSED' }));
    expect(udp.emit).toHaveBeenCalledWith('error', expect.anything());
    expect(noted).toEqual(['udp', 'udp', 'udp']);
  });

  it('counts every program that is started', () => {
    const { called, noted, childProcess } = install();
    new childProcess.ChildProcess().spawn({ file: 'sample' });
    childProcess.spawnSync('sample'); childProcess.execFileSync('sample'); childProcess.execSync('sample');
    expect(called.program).toHaveBeenCalledTimes(4);
    expect(noted).toEqual(['program', 'program', 'program', 'program']);
  });

  it('reports counts, apart for the start and for the requests, and nothing else', () => {
    expect(countAttempts('start\ntcp\nprogram\nrequests\nudp\nstart\ntcp\nrequests\n')).toEqual({
      start: { tcp: 2, udp: 0, program: 1 }, requests: { tcp: 0, udp: 1, program: 0 } });
    expect(() => countAttempts('start\nelsewhere.invalid\n')).toThrow('unknown line');
  });

  describe('the recording display on a measured start', () => {
    const port = 28404;
    function fixture() {
      const events = [];
      const markers = new Map();
      const server = { pid: 12, exitCode: null, signalCode: null };
      const marker = displayMarker('/sample', 'enforcing');
      const signal = () => {
        markers.set(marker + '-' + server.pid, 'ready');
        events.push('display listening');
      };
      const sockets = install({ port, signal });
      let now = 0;
      const tick = vi.fn();
      const phase = name => {
        events.push(name);
        sockets.noted.push(name);
      };
      const signIn = vi.fn(() => events.push('sign-in'));
      const run = () => measureOwnSet({
        server, marker, phase, sendAll: signIn, timeoutMs: 40, now: () => now,
        readMarker: file => markers.get(file),
        pause: async ms => { now += ms; tick(); },
      });
      return { ...sockets, events, markers, marker, server, tick, signIn, run };
    }

    it('keeps recording startup before sign-in even when the app answers first', async () => {
      const { Server, childProcess, tcp, noted, events, tick, run } = fixture();
      new Server().listen({ port: port - 3 });
      events.push('app answered');
      tick.mockImplementationOnce(() => {
        events.push('recording starting');
        childProcess.spawnSync('sample');
        tcp.connect({ host: 'elsewhere.invalid', port: 443 });
        new Server().listen({ port });
      });
      await run();
      await settled();
      expect(events).toEqual(['app answered', 'recording starting', 'display listening', 'requests', 'sign-in']);
      expect(noted).toEqual(['program', 'tcp', 'requests']);
      expect(tcp.destroy).toHaveBeenCalledWith(expect.objectContaining({ code: 'ECONNREFUSED' }));
    });

    it('accepts the display event that arrived before the app answered', async () => {
      const { Server, events, tick, run } = fixture();
      const listener = new Server();
      const original = vi.fn();
      listener.once('listening', original);
      listener.listen({ port });
      await run();
      expect(original).toHaveBeenCalledOnce();
      expect(events).toEqual(['display listening', 'requests', 'sign-in']);
      expect(tick).not.toHaveBeenCalled();
    });

    it('times out without sign-in on unrelated listeners and a forged event', async () => {
      const { Server, events, run } = fixture();
      new Server().listen({ port: port + 1 });
      new Server().listen('/sample.sock');
      const closed = new Server();
      closed.bound = { port };
      closed.emit('listening');
      await expect(run()).rejects.toThrow(/display.*time/i);
      expect(events).toEqual([]);
    });

    it('rejects a marker from another mode, generation or child, or with unexpected contents', async () => {
      const { markers, marker, server, events, run } = fixture();
      markers.set(displayMarker('/sample', 'legacy') + '-' + server.pid, 'ready');
      markers.set(displayMarker('/sample', 'enforcing') + '-' + server.pid, 'ready');
      markers.set(marker + '-99', 'ready');
      markers.set(marker + '-' + server.pid, 'ready\nextra');
      await expect(run()).rejects.toThrow(/display.*time/i);
      expect(events).toEqual([]);
    });

    it.each([{ exitCode: 0 }, { signalCode: 'SIGTERM' }])('stops on early exit %j even with a marker', async result => {
      const { Server, server, tick, signIn, run } = fixture();
      tick.mockImplementationOnce(() => {
        new Server().listen({ port });
        Object.assign(server, result);
      });
      await expect(run()).rejects.toThrow(/exit/i);
      expect(tick).toHaveBeenCalledOnce();
      expect(signIn).not.toHaveBeenCalled();
    });

    it('counts sign-in as requests and propagates its failure', async () => {
      const { Server, childProcess, signIn, noted, run } = fixture();
      new Server().listen({ port });
      signIn.mockImplementationOnce(() => {
        childProcess.execSync('sample');
        throw new Error('sign-in failed');
      });
      await expect(run()).rejects.toThrow('sign-in failed');
      expect(countAttempts(noted.join('\n')).requests.program).toBe(1);
    });
  });
});

describe('the measured server after teardown', () => {
  function fixture(status, afterClose = () => {}) {
    const child = { exitCode: null, signalCode: null };
    const noted = ['start', 'program'];
    const stderr = vi.fn();
    const report = vi.fn();
    const start = async work => {
      try {
        return await work(child);
      } finally {
        Object.assign(child, status);
        noted.push('udp');
        afterClose();
      }
    };
    const run = async work => {
      const rows = await withMeasuredServer(start, async server => {
        expect(server).toBe(child);
        noted.push('requests', 'tcp');
        return work();
      }, () => countAttempts(noted.join('\n')), stderr);
      report(rows);
    };
    const counts = { attempts: {
      start: { tcp: 0, udp: 0, program: 1 },
      requests: { tcp: 1, udp: 1, program: 0 },
    } };
    return { run, stderr, report, counts, noted };
  }

  it.each(['sign-in', 'request'])('preserves the %s failure and emits only counts after close', async operation => {
    const { run, stderr, report, counts } = fixture({ exitCode: 1 });
    const failure = new Error(operation + ' failed');
    await expect(run(async () => { throw failure; })).rejects.toBe(failure);
    expect(stderr).toHaveBeenCalledExactlyOnceWith(JSON.stringify(counts));
    expect(report).not.toHaveBeenCalled();
  });

  it('preserves the request error when the counter cannot be read', async () => {
    const { run, stderr, noted } = fixture({ signalCode: 'SIGTERM' });
    const failure = new Error('request failed');
    await expect(run(() => {
      noted.push('invalid record');
      throw failure;
    })).rejects.toBe(failure);
    expect(stderr).not.toHaveBeenCalledWith(expect.stringContaining('invalid record'));
  });

  it('preserves the original error when teardown also rejects', async () => {
    const { run, stderr, counts } = fixture({ exitCode: 1 }, () => { throw new Error('close failed'); });
    const failure = new Error('sign-in failed');
    await expect(run(() => { throw failure; })).rejects.toBe(failure);
    expect(stderr).toHaveBeenCalledExactlyOnceWith(JSON.stringify(counts));
  });

  it.each(['legacy', 'enforcing'])('rejects a nonzero exit in the %s measurement before reporting success', async mode => {
    const { run, stderr, report, counts } = fixture({ exitCode: 1 });
    await expect(run(() => [mode])).rejects.toThrow(/exit.*1/i);
    expect(stderr).toHaveBeenCalledExactlyOnceWith(JSON.stringify(counts));
    expect(report).not.toHaveBeenCalled();
  });

  it.each([{ exitCode: 0 }, { signalCode: 'SIGTERM' }, { signalCode: 'SIGKILL' }])('accepts planned shutdown %j', async status => {
    const { run, stderr, report } = fixture(status);
    await run(() => ['sample']);
    expect(report).toHaveBeenCalledExactlyOnceWith(['sample']);
    expect(stderr).not.toHaveBeenCalled();
  });
});

describe('the exit status for a set of its own', () => {
  it.each(['tcp', 'udp', 'program'])('fails on a request-time %s attempt even when decisions agree', kind => {
    const attempts = countAttempts('start\nprogram\nrequests\n' + kind);
    expect(setExitCode(0, attempts)).toBe(1);
    expect(attempts.requests[kind]).toBe(1);
  });

  it('keeps the comparison result when attempts belong to startup alone', () => {
    const attempts = countAttempts('start\ntcp\nudp\nprogram\nrequests\n');
    expect(setExitCode(0, attempts)).toBe(0);
    expect(setExitCode(1, attempts)).toBe(1);
  });
});
