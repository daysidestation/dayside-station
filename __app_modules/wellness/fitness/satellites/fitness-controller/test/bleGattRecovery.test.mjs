import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { BLEManager } from '../src/ble.mjs';
import { PunchingBallDecoder } from '../src/decoders/punching_ball.mjs';

const fake = fileURLToPath(new URL('./fixtures/fake_bleak', import.meta.url));
const ball = { type: 'punching_ball', address: '00:00:00:00:00:01', characteristic: PunchingBallDecoder.CHARACTERISTIC };

function run(steps) {
  const script = new BLEManager(() => {}).generateMonitorScript(ball)
    .replace(/^BACKOFF_MAX_S = .*$/m, 'BACKOFF_MAX_S = 4');
  assert.match(script, /^CLEAR_BLUEZ_CACHE = False$/m);
  const harness = `
import sys, os, time, asyncio, subprocess, json
sys.path.insert(0, os.environ["PYTHONPATH"])
import bleak
assert bleak.__file__ == os.path.join(sys.path[0], "bleak", "__init__.py")
def forbidden(*args, **kwargs):
    raise SystemExit(9)
subprocess.Popen = os.system = forbidden
def audit(event, args):
    if event in ("socket.connect", "socket.bind", "subprocess.Popen"):
        forbidden()
sys.addaudithook(audit)
elapsed = 0
async def sleep(seconds):
    global elapsed
    print(json.dumps({"slept": seconds}))
    elapsed += seconds
    if elapsed > 25:
        raise SystemExit(0)
time.monotonic = lambda: elapsed
asyncio.sleep = sleep
if os.environ["FAKE_STEPS"] == "missing":
    async def absent(self):
        await sleep(8)
        raise asyncio.TimeoutError()
    asyncio.Event.wait = absent
`;
  const out = spawnSync('python3', ['-I', '-S', '-B', '-c', harness + script], {
    env: { PATH: process.env.PATH, PYTHONPATH: fake, FAKE_TARGET: ball.address, FAKE_STEPS: steps },
    timeout: 3000, encoding: 'utf8',
  });
  assert.ifError(out.error);
  assert.ok([0, 3, 8].includes(out.status), out.stderr || String(out.status));
  const lines = out.stdout.trim().split('\n').map(line => JSON.parse(line));
  return { exitCode: out.status, lines, errors: lines.filter(l => l.status === 'error') };
}

async function supervise(t) {
  t.mock.method(console, 'log', () => {});
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const children = [];
  const events = [];
  const m = new BLEManager(() => {}, {
    spawn() {
      const child = Object.assign(new EventEmitter(), {
        stdout: new EventEmitter(), stderr: new EventEmitter(), kill() { this.emit('close', null); },
        send(line) { this.stdout.emit('data', JSON.stringify(line) + '\n'); },
      });
      children.push(child);
      return child;
    },
    logEvent: (_, name, data) => events.push({ name, data }),
  });
  t.after(() => m.cleanup());
  m.knownDevices = { one: ball, two: { ...ball, address: '00:00:00:00:00:02' } };
  await m.startMonitoring('one');
  return { children, m, find: suffix => events.filter(e => e.name.endsWith('.' + suffix)) };
}

test('five notify errors despite discovery', async t => {
  const { exitCode, errors, lines } = run('notify');
  assert.equal(exitCode, 3);
  const retries = errors.map(e => e.retry_s);
  assert.deepEqual(retries, [0.5, 1, 2, 4]);
  assert.deepEqual(lines.filter(l => l.slept != null).map(l => l.slept), retries);
  assert.equal(lines.filter(l => l.status === 'fatal').length, 1);
  const { m, children, find } = await supervise(t);
  for (let i = 0; i < 28; i++) {
    const child = children[i];
    lines.forEach(line => child.send(line));
    child.emit('close', 3);
    assert.equal(m.activeMonitors.size, 0);
    t.mock.timers.tick(2000);
    assert.equal(children.length, i + 2);
    assert.equal(m.activeMonitors.size, 1);
  }
  assert.equal(find('monitor_restarted').length, 28);
  assert.equal(find('monitor_wedged').length, 28);
  assert.equal(find('monitor_wedged')[0].data.phase, 'notify');
  const last = children.at(-1);
  last.send(errors[0]);
  assert.equal(find('scan_error').length, 1);
  assert.equal(find('reconnect_scheduled').length, 1);
  t.mock.timers.tick(5000);
  assert.equal(find('retry_summary')[0].data.count, 141);
  last.send({ status: 'connected' });
  assert.equal(find('recovered').length, 0);
  last.send({ status: 'alive' });
  assert.equal(find('recovered')[0].data.count, 141);
});

for (const step of ['scan', 'connect', 'drop']) {
  test(step + ' failures are bounded', () => {
    const { exitCode, errors } = run(step);
    assert.equal(exitCode, 3);
    assert.deepEqual(errors.map(e => e.consecutive), [1, 2, 3, 4]);
    assert.ok(errors.every(e => e.phase === (step === 'drop' ? 'notify' : step)));
  });
}

test('idle', () => {
  const idle = run('notify,idle');
  assert.equal(idle.exitCode, 0);
  assert.equal(idle.lines.filter(l => l.status === 'alive').length, 2);
  assert.ok(!idle.lines.some(l => l.type === 'data'));
  const missing = run('missing');
  assert.equal(missing.errors.length, 0);
  assert.ok(missing.lines.some(l => l.status === 'waiting'));
  const stable = run('notify,stable,notify');
  assert.equal(stable.exitCode, 3);
  assert.deepEqual(stable.errors.map(e => e.consecutive), [1, 1, 2, 3, 4]);
  const resumed = run('connect,scan,notify,data,notify');
  assert.deepEqual(resumed.errors.map(e => e.consecutive), [1, 1, 2, 1, 2, 3, 4]);
});

test('stop', async t => {
  const { children, m } = await supervise(t);
  await m.startMonitoring('two');
  children[1].send({ status: 'listening' });
  children[0].emit('close', 3);
  assert.equal(await m.stopMonitoring(ball.address), true);
  t.mock.timers.tick(5000);
  assert.equal(children.length, 2);
  assert.equal(m.monitorState.get(m.knownDevices.two.address).link, 'connected');
});
