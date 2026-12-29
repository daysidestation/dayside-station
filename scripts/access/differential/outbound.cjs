/**
 * Test preload for a disposable server. It covers Node's own sockets: a TCP connection to
 * another machine is refused before it starts, and no UDP packet leaves at all. Programs the
 * server starts are counted, not stopped. It does not see lookups through `node:dns`, native
 * add-ons, or what a started program does. Only kinds are written down, never an address.
 */
const LOOPBACK = /^(localhost|127(\.\d+){3}|::1|::ffff:127(\.\d+){3})$/i;
const refused = () => Object.assign(new Error('Refused by the test installation'), { code: 'ECONNREFUSED' });

function guard({ net, dgram, childProcess, note, display }) {
  if (display) {
    // Observe the bound socket, including an early event before the app answers.
    const emit = net.Server.prototype.emit;
    net.Server.prototype.emit = function (event, ...args) {
      if (event === 'listening' && this.listening && this.address()?.port === display.port) display.signal();
      return emit.call(this, event, ...args);
    };
  }
  const tcp = net.Socket.prototype;
  const connect = tcp.connect;
  tcp.connect = function (...args) {
    // Node passes its own calls on as one array of normalized arguments.
    const [first, second] = Array.isArray(args[0]) ? args[0] : args;
    const options = typeof first === 'object' && first !== null ? first
      : /^\d+$/.test(String(first)) ? { host: typeof second === 'string' ? second : undefined } : { path: first };
    if (options.path || !options.host || LOOPBACK.test(options.host)) return connect.apply(this, args);
    note('tcp');
    process.nextTick(() => this.destroy(refused()));
    return this;
  };
  for (const method of ['send', 'connect']) {
    dgram.Socket.prototype[method] = function (...args) {
      note('udp');
      const done = args.at(-1);
      if (typeof done === 'function') process.nextTick(done, refused());
      else process.nextTick(() => this.emit('error', refused()));
    };
  }
  const spawn = childProcess.ChildProcess.prototype.spawn;
  childProcess.ChildProcess.prototype.spawn = function (...args) { note('program'); return spawn.apply(this, args); };
  for (const method of ['spawnSync', 'execFileSync', 'execSync']) {
    const run = childProcess[method];
    childProcess[method] = function (...args) { note('program'); return run.apply(this, args); };
  }
}

module.exports = { guard };
const file = process.env.DAYSIDE_DIFFERENTIAL_OUTBOUND;
if (file) {
  const { appendFileSync, writeFileSync } = require('node:fs');
  const marker = process.env.DAYSIDE_DIFFERENTIAL_DISPLAY;
  // NODE_OPTIONS is inherited by programs the server runs. Only the measured backend can signal.
  const display = marker && process.env.NODE_ENV === 'test' && process.argv[1] === require('node:path').resolve('__backend/index.js')
    ? {
      port: Number(process.env.DAYSIDE_DIFFERENTIAL_DISPLAY_PORT),
      signal: () => writeFileSync(marker + '-' + process.pid, 'ready', { flag: 'wx', mode: 0o600 }),
    } : undefined;
  guard({ net: require('node:net'), dgram: require('node:dgram'), childProcess: require('node:child_process'),
    note: kind => appendFileSync(file, kind + '\n'), display });
  // Named imports of node:child_process keep the first function they saw.
  require('node:module').syncBuiltinESMExports();
}
