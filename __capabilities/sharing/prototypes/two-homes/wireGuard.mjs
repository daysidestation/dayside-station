/**
 * Two homes behind their own routers, joined first by WireGuard and then by a relay on the open network.
 * Needs Linux with the WireGuard module, and Docker. Everything it makes carries one label and is removed.
 *
 *   oak: station + NAS ─ router ─┐
 *                                ├─ public 203.0.113.0/24 ─ relay container
 *   elm: station ─────── router ─┘
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomId, secretKey } from '../../../connectivity/portable/public.mjs';

const TAG = 'dayside-two-homes', ROOT = fileURLToPath(new URL('../../../../', import.meta.url)).replace(/\/$/, '');
const quiet = { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] };
const docker = (...args) => execFileSync('docker', args, quiet).trim();
const attempt = act => { try { return act(); } catch { return null; } };
const run = (name, ...args) => docker('run', '-d', '--label', TAG, '--name', `${TAG}-${name}`, ...args);
const inside = (name, ...command) => docker('exec', `${TAG}-${name}`, ...command);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(what, act) {
  for (let end = Date.now() + 60_000; Date.now() < end; await sleep(500)) { const value = attempt(act); if (value) return value; }
  throw new Error(what + ' did not happen');
}
function clean() {
  const ids = docker('ps', '-aq', '--filter', 'label=' + TAG).split('\n').filter(Boolean);
  if (ids.length) docker('rm', '-f', ...ids);
  const nets = docker('network', 'ls', '-q', '--filter', 'label=' + TAG).split('\n').filter(Boolean);
  if (nets.length) docker('network', 'rm', ...nets);
}
const PUBLIC = '203.0.113', PORT = 51820, WG = { oak: '198.51.100.1', elm: '198.51.100.2' };

function home(name, number, data) {
  const lan = `192.0.2.${number * 64}`, at = host => `192.0.2.${number * 64 + host}`;
  docker('network', 'create', '--label', TAG, '--subnet', lan + '/26', '--gateway', at(1), `${TAG}-${name}`);
  run(name + '-router', '--network', `${TAG}-${name}`, '--ip', at(2), '--cap-add', 'NET_ADMIN', '--sysctl', 'net.ipv4.ip_forward=1', TAG, 'sleep', '3600');
  docker('network', 'connect', '--ip', `${PUBLIC}.${10 + number}`, `${TAG}-public`, `${TAG}-${name}-router`);
  const rule = (...args) => inside(name + '-router', 'iptables', ...args);
  rule('-t', 'nat', '-A', 'POSTROUTING', '-s', lan + '/26', '-d', PUBLIC + '.0/24', '-j', 'MASQUERADE');
  run(name, '--network', `${TAG}-${name}`, '--ip', at(3), '--cap-add', 'NET_ADMIN', '--sysctl', 'net.ipv4.ip_forward=1', '-e', 'HOME_NAME=' + name, '-e', 'DATA_DIR=/data', '-e', 'CONTROL_PORT=9100',
    '-v', `${ROOT}/__capabilities:/app/__capabilities:ro`, TAG, 'sh', '-c', `mkdir -p /data; printf %s "$DATA" > /data/calendar.json; exec node /app/__capabilities/sharing/prototypes/two-homes/station.mjs`.replace('"$DATA"', `'${JSON.stringify(data)}'`));
  inside(name, 'ip', 'route', 'replace', 'default', 'via', at(2));
  const tell = (...call) => JSON.parse(inside(name, 'node', '-e', `fetch('http://127.0.0.1:9100',{method:'POST',body:process.argv[1]}).then(r=>r.text()).then(t=>console.log(t))`, JSON.stringify(call)));
  return { name, at, rule, tell, reach: address => attempt(() => inside(name, 'wget', '-T', '2', '-t', '1', '-qO-', 'http://' + address)) !== null };
}
function tunnel(one, other, { listen, endpoint } = {}) {
  inside(one.name, 'ip', 'link', 'add', 'wg0', 'type', 'wireguard');
  inside(one.name, 'ip', 'addr', 'add', WG[one.name] + '/32', 'dev', 'wg0');
  inside(one.name, 'sh', '-c', `umask 077; printf %s '${one.wg.secret}' > /wg.key; wg set wg0 private-key /wg.key ${listen ? 'listen-port ' + listen : ''} peer ${other.wg.key} allowed-ips ${WG[other.name]}/32 ${endpoint ? `endpoint ${endpoint} persistent-keepalive 5` : ''}`);
  inside(one.name, 'ip', 'link', 'set', 'wg0', 'up');
  inside(one.name, 'ip', 'route', 'add', WG[other.name] + '/32', 'dev', 'wg0');
}

clean();
try {
  execFileSync('docker', ['build', '-q', '-t', TAG, '-'], { ...quiet, input: 'FROM node:24-alpine\nRUN apk add --no-cache wireguard-tools iptables iproute2 && mkdir /app && cd /app && npm install --no-save --ignore-scripts ws@8\n' });
  docker('build', '-q', '-t', TAG + '-relay', '-f', `${ROOT}/__capabilities/connectivity/services/relay/container/Dockerfile`, `${ROOT}/__capabilities/connectivity`);
  docker('network', 'create', '--label', TAG, '--subnet', PUBLIC + '.0/24', '--gateway', PUBLIC + '.1', `${TAG}-public`);
  const token = randomId(32);
  run('relay', '--network', `${TAG}-public`, '--ip', PUBLIC + '.20', '-e', 'RELAY_NAME=relay.example', '-e', 'SETUP_DIGEST=' + await secretKey(token), TAG + '-relay');
  const oak = home('oak', 1, { family: [{ title: 'Recital', at: '2030-01-02', notes: 'private' }] }), elm = home('elm', 2, {});
  run('oak-nas', '--network', `${TAG}-oak`, '--ip', oak.at(9), TAG, 'node', '-e', "require('http').createServer((q,r)=>r.end('files')).listen(80)");
  await until('the NAS', () => oak.reach(oak.at(9)));
  const oakIs = await until('Oak', () => oak.tell('who')), elmIs = await until('Elm', () => elm.tell('who'));

  // The tunnel carries one address each way, and Oak's own firewall allows one port on it.
  for (const one of [oak, elm]) { const secret = inside(one.name, 'wg', 'genkey'); one.wg = { secret, key: inside(one.name, 'sh', '-c', `echo '${secret}' | wg pubkey`) }; }
  oak.rule('-t', 'nat', '-A', 'PREROUTING', '-d', `${PUBLIC}.11`, '-p', 'udp', '--dport', String(PORT), '-j', 'DNAT', '--to-destination', `${oak.at(3)}:${PORT}`);
  tunnel(oak, elm, { listen: PORT });
  tunnel(elm, oak, { endpoint: `${PUBLIC}.11:${PORT}` });
  for (const rule of [['INPUT', '-i', 'wg0', '-p', 'tcp', '--dport', '8080', '-j', 'ACCEPT'], ['INPUT', '-i', 'wg0', '-m', 'state', '--state', 'ESTABLISHED', '-j', 'ACCEPT'], ['INPUT', '-i', 'wg0', '-j', 'DROP'], ['FORWARD', '-i', 'wg0', '-j', 'DROP']]) inside('oak', 'iptables', '-A', ...rule);
  const homeToken = randomId(32);
  docker('exec', '-d', '-e', 'RELAY_NAME=oak.home', '-e', 'SETUP_DIGEST=' + await secretKey(homeToken), '-e', 'DATA_DIR=/data/relay', '-e', 'HOST=' + WG.oak, `${TAG}-oak`, 'node', '/app/__capabilities/connectivity/services/relay/container/serve.mjs');
  docker('exec', '-d', `${TAG}-oak`, 'node', '-e', "require('http').createServer((q,r)=>r.end('other')).listen(9000)");

  const pair = (address, secret) => JSON.parse(inside('oak', 'node', '-e', 'fetch(process.argv[1],{method:"POST",headers:{authorization:"Bearer "+process.argv[2]}}).then(r=>r.text()).then(t=>console.log(t))', `http://${address}/pairing`, secret));
  const routes = { wireGuard: 'ws://' + WG.oak + ':8080', relay: `ws://${PUBLIC}.20:8080` };
  const enter = (route, secret) => { oak.tell('join', { url: route, ...pair(route.slice(5), secret) }); };
  await until('the relay at home', () => pair(WG.oak + ':8080', homeToken).code);
  enter(routes.wireGuard, homeToken);
  oak.tell('trust', { key: elmIs.key, name: 'Elm', grants: [{ operation: 'calendar.upcoming', resource: 'family', fields: ['title', 'at'] }] });
  const ask = (url, resource = 'family') => elm.tell('ask', { url, home: oakIs, operation: 'calendar.upcoming', resource });
  const works = answer => answer.answer?.[0]?.title === 'Recital' && !('notes' in answer.answer[0]);
  await until('sharing over WireGuard', () => works(ask(routes.wireGuard)));
  const grants = oak.tell('shares');

  // Nothing else is reachable, even when Elm tries to route to it.
  inside('elm', 'wg', 'set', 'wg0', 'peer', oak.wg.key, 'allowed-ips', `${WG.oak}/32,${oak.at(0)}/26`);
  inside('elm', 'ip', 'route', 'add', oak.at(0) + '/26', 'dev', 'wg0');
  const blocked = { nas: !elm.reach(oak.at(9)), otherPort: !elm.reach(WG.oak + ':9000'), oakLan: !elm.reach(oak.at(3) + ':9000') };
  assert.deepEqual(blocked, { nas: true, otherPort: true, oakLan: true });
  assert.equal(oak.reach(oak.at(3) + ':9000'), true);
  assert.equal(ask(routes.wireGuard, 'medical').code, 'forbidden');

  // The tunnel goes away. The same grant answers through the relay, with only outbound connections.
  enter(routes.relay, token);
  await until('sharing through the relay', () => works(ask(routes.relay)));
  inside('elm', 'ip', 'link', 'del', 'wg0');
  assert.equal(ask(routes.wireGuard).code, 'offline');
  assert.ok(works(ask(routes.relay)));
  assert.deepEqual(oak.tell('shares'), grants);
  docker('stop', '-t', '2', `${TAG}-relay`);
  assert.equal(ask(routes.relay).code, 'offline');
  assert.equal(oak.tell('local').family.length, 1);
  docker('start', `${TAG}-relay`);
  // Its folder was kept, so nobody pairs again.
  await until('the relay again', () => works(ask(routes.relay)));
  const memory = docker('stats', '--no-stream', '--format', '{{.CPUPerc}} {{.MemUsage}}', `${TAG}-relay`);
  console.log(JSON.stringify({ wireGuard: 'shared', relay: 'shared', grantsUnchanged: true, blocked, relayIdle: memory, relayImage: docker('image', 'inspect', '-f', '{{.Size}}', TAG + '-relay') }, null, 1));
} catch (error) {
  for (const name of ['oak', 'elm', 'relay']) console.error(name, attempt(() => docker('logs', '--tail', '30', `${TAG}-${name}`)), attempt(() => inside(name, 'cat', '/data/log')));
  throw error;
} finally { attempt(clean); }
