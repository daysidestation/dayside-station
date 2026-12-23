// Preload for a synthetic installation. Everything the server tries to send out is
// written down and stopped here: network connections, datagrams and helper programs.
// isolate.py refuses the same system calls in the kernel, in case something gets past.
require('../access/preflight/bind.cjs');
const net = require('node:net');
const dgram = require('node:dgram');
const http = require('node:http');
const https = require('node:https');
const childProcess = require('node:child_process');
const { syncBuiltinESMExports } = require('node:module');
const { basename } = require('node:path');

const KEPT = 10000;
const effects = [];
let seq = 0;
function record(effect) {
  const entry = { seq: ++seq, at: Date.now(), ...effect };
  effects.push(entry);
  if (effects.length > KEPT) effects.shift();
  return entry;
}
Object.defineProperty(globalThis, Symbol.for('dayside.outbound-capture'), {
  value: Object.freeze({ record, list: () => [...effects] }),
});
const captured = () => Object.assign(new Error('Captured by the test harness'), { code: 'ECONNREFUSED' });

net.Socket.prototype.connect = function (...args) {
  const [first, second] = Array.isArray(args[0]) ? args[0] : args;
  const target = first !== null && typeof first === 'object' ? first
    : Number.isInteger(Number(first)) ? { port: Number(first), host: typeof second === 'string' ? second : 'localhost' } : { path: first };
  record({ kind: 'connection', ...(target.path ? { path: target.path } : { host: target.host ?? 'localhost', port: Number(target.port) }) });
  this.connecting = true;
  process.nextTick(() => this.destroy(captured()));
  return this;
};
dgram.Socket.prototype.send = function (...args) {
  record({ kind: 'datagram' });
  const callback = args.at(-1);
  if (typeof callback === 'function') process.nextTick(callback, captured());
};

// The request line, for assertions. The connection underneath is stopped above.
const describe = (method, url) => ({ kind: 'http', method: (method ?? 'GET').toUpperCase(), host: url.host, path: url.pathname });
for (const [module, protocol] of [[http, 'http:'], [https, 'https:']]) {
  const request = module.request;
  module.request = function (...args) {
    try {
      const options = args.find(value => value !== null && typeof value === 'object' && !(value instanceof URL)) ?? {};
      const url = typeof args[0] === 'string' || args[0] instanceof URL ? new URL(args[0])
        : new URL((options.path ?? '/'), `${protocol}//${options.hostname ?? options.host ?? 'localhost'}${options.port ? ':' + options.port : ''}`);
      record(describe(options.method, url));
    } catch { record({ kind: 'http', method: null, host: null, path: null }); }
    return request.apply(this, args);
  };
  module.get = function (...args) { const req = module.request(...args); req.end(); return req; };
}
const fetch = globalThis.fetch;
globalThis.fetch = function (input, init) {
  try { record(describe(init?.method ?? input?.method, new URL(input?.url ?? input))); } catch { record({ kind: 'http', method: null, host: null, path: null }); }
  return fetch.call(this, input, init);
};

// Programs that only read local files may run. Any other could reach a device.
const local = new Set(['git', 'ffmpeg', 'ffprobe', 'node']);
for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync']) {
  const original = childProcess[name];
  const wrapped = function (command, ...rest) {
    const program = basename(String(command).trim().split(/\s+/)[0]);
    const shell = name.startsWith('exec') && !name.startsWith('execFile');
    if (local.has(program) && !shell) return original.call(this, command, ...rest);
    record({ kind: 'program', program });
    return original.call(this, shell ? 'exit 127' : '/nonexistent/captured-by-test-harness', ...rest);
  };
  // util.promisify(exec) and promisify(execFile) resolve with { stdout, stderr }.
  const custom = original[require('node:util').promisify.custom];
  if (custom) {
    Object.defineProperty(wrapped, require('node:util').promisify.custom, { value: (command, ...rest) => new Promise((resolve, reject) => {
      wrapped(command, ...rest, (error, stdout, stderr) => (error ? reject(Object.assign(error, { stdout, stderr })) : resolve({ stdout, stderr })));
    }) });
  }
  childProcess[name] = wrapped;
}
syncBuiltinESMExports();
