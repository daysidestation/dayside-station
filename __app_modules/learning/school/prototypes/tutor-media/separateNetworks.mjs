/**
 * Learner and tutor on separate networks, each behind its own NAT, and an optional recording.
 * Needs Linux, Docker and LIVEKIT_CLIENT (livekit-client.esm.mjs). Uses only made-up data.
 * Reference: __docs/reference/sharing/livekit-tutor-prototype.md
 *
 *   home 10.210.1.0/24 ─ NAT ─┐
 *                             ├─ public 203.0.113.0/24 ─ LiveKit, Redis, Egress, RTMP
 *   away 10.210.2.0/24 ─ NAT ─┘
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { LiveKitRooms } from '../../../../../__backend/src/1_adapters/media-session/LiveKitRooms.mjs';
import { buildPages } from './build.mjs';
import { startStation } from './station.case.mjs';

const ROOT = path.resolve(import.meta.dirname, '../../../../..'), SDK = process.env.LIVEKIT_CLIENT, TAG = 'tutor-media';
const IMAGES = { livekit: 'livekit/livekit-server:v1.14.1', egress: 'livekit/egress:v1.15.0', redis: 'redis:7-alpine', rtmp: 'bluenviron/mediamtx:1.23.0', net: 'nicolaka/netshoot:v0.17' };
const browserImage = `mcr.microsoft.com/playwright:v${JSON.parse(execFileSync('node', ['-p', 'JSON.stringify(require("playwright/package.json"))'], { cwd: ROOT })).version}-noble`;
const PUBLIC = '203.0.113.10';
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const run = (name, ...args) => docker('run', '-d', '--name', `${TAG}-${name}`, '--label', TAG, ...args);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(what, read, seconds = 60) {
  const end = Date.now() + seconds * 1000; let last;
  while (Date.now() < end) { try { last = await read(); if (last) return last; } catch (error) { last = error.message; } await wait(200); }
  throw new Error(`Timed out: ${what} (${JSON.stringify(last)})`);
}
function clean() {
  const ids = docker('ps', '-aq', '--filter', 'label=' + TAG);
  if (ids) docker('rm', '-f', ...ids.split('\n'));
  const nets = docker('network', 'ls', '-q', '--filter', 'label=' + TAG);
  if (nets) docker('network', 'rm', ...nets.split('\n'));
}
/** A network of its own, a router with NAT, and a Chromium whose only way out is that router. */
async function place(name, number) {
  const subnet = `10.210.${number}`, port = 3300 + number;
  docker('network', 'create', '--label', TAG, '--subnet', subnet + '.0/24', '--gateway', subnet + '.1', `${TAG}-${name}`);
  run(name + '-router', '--network', `${TAG}-${name}`, '--ip', subnet + '.2', '--cap-add', 'NET_ADMIN', '--sysctl', 'net.ipv4.ip_forward=1', IMAGES.net, 'sleep', '3600');
  docker('network', 'connect', '--ip', `203.0.113.${number + 1}`, `${TAG}-public`, `${TAG}-${name}-router`);
  const route = (...args) => docker('exec', `${TAG}-${name}-router`, ...args);
  route('iptables', '-t', 'nat', '-A', 'POSTROUTING', '-s', subnet + '.0/24', '-d', '203.0.113.0/24', '-j', 'MASQUERADE');
  run(name + '-browser', '--network', `${TAG}-${name}`, '--ip', subnet + '.10', '--shm-size', '1g', '-v', `${ROOT}/node_modules:/work/node_modules:ro`, '-w', '/work', browserImage,
    'node', '-e', `require('playwright').chromium.launchServer({host:'0.0.0.0',port:${port},wsPath:'/b',args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']})`);
  docker('run', '--rm', '--network', `container:${TAG}-${name}-browser`, '--cap-add', 'NET_ADMIN', IMAGES.net, 'ip', 'route', 'replace', 'default', 'via', subnet + '.2');
  // The page and the relay appear on localhost, because browsers give a camera only to secure pages. Media takes the real route.
  for (const port of [8080, 8081]) run(`${name}-page-${port}`, '--network', `container:${TAG}-${name}-browser`, IMAGES.net, 'socat', `TCP-LISTEN:${port},bind=127.0.0.1,fork,reuseaddr`, `TCP:${subnet}.1:${port}`);
  const browser = await until(name + ' browser', () => chromium.connect(`ws://${subnet}.10:${port}/b`));
  return { subnet, browser, route, reach: address => { try { docker('run', '--rm', '--network', `container:${TAG}-${name}-browser`, IMAGES.net, 'ping', '-c1', '-W1', address); return true; } catch { return false; } } };
}
/** The camera is one flat color, so a change of color marks a moment in the recording. */
const camera = () => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }), paint = canvas.getContext('2d');
  window.color = '#0000ff';
  setInterval(() => { paint.fillStyle = window.color; paint.fillRect(0, 0, 640, 360); }, 33);
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = wants => wants.video ? Promise.resolve(canvas.captureStream(30)) : real(wants);
};
const frames = (one, person) => one.evaluate(who => [...document.querySelectorAll('video')].find(row => row.dataset.person.startsWith(who))?.getVideoPlaybackQuality().totalVideoFrames ?? 0, person);
async function moving(one, person) {
  const what = `video of the ${person}`, from = await until(what, () => frames(one, person)).catch(async error => { console.log(await one.locator('body').innerText()); throw error; });
  await until(what, async () => await frames(one, person) > from + 10);
}
const kinds = async one => [...new Set((await one.evaluate(() => window.mediaRoute())).map(row => row.kind))];

const out = mkdtempSync(path.join(tmpdir(), 'tutor-out-')), results = {};
mkdirSync(path.join(out, 'files')); execFileSync('chmod', ['777', path.join(out, 'files')]);
clean();
const stations = [];
try {
  docker('network', 'create', '--label', TAG, '--subnet', '203.0.113.0/24', '--gateway', '203.0.113.1', `${TAG}-public`);
  const key = 'prototype', secret = randomBytes(32).toString('hex'), pages = await buildPages(path.join(out, 'pages'));
  run('redis', '--network', `${TAG}-public`, '--ip', '203.0.113.20', IMAGES.redis);
  run('rtmp', '--network', `${TAG}-public`, '--ip', '203.0.113.21', IMAGES.rtmp);
  run('livekit', '--network', `${TAG}-public`, '--ip', PUBLIC, '-e', 'LIVEKIT_CONFIG=' + JSON.stringify({ port: 7880, keys: { [key]: secret }, redis: { address: '203.0.113.20:6379' },
    room: { auto_create: false }, token_revocation: { enabled: true, ttl: '15m' }, rtc: { udp_port: 7882, tcp_port: 7881, node_ip: PUBLIC, use_external_ip: false },
    turn: { enabled: true, domain: PUBLIC, udp_port: 3478, relay_range_start: 30000, relay_range_end: 30100 } }), IMAGES.livekit);
  const rooms = new LiveKitRooms({ url: `http://${PUBLIC}:7880`, key, secret });
  await until('LiveKit', () => fetch(rooms.url).then(response => response.ok));
  const home = await place('home', 1), away = await place('away', 2);
  assert.equal(home.reach(away.subnet + '.10'), false); assert.equal(away.reach(home.subnet + '.10'), false);
  assert.equal(away.reach(PUBLIC), true);

  async function lesson(options = {}) {
    await rooms.close('lesson-fractions').catch(() => {});
    await rooms.open('lesson-fractions', { people: 4 });
    const station = await startStation({ rooms, pages, sdk: SDK, host: '0.0.0.0', port: 8080, relayPort: 8081, ...options });
    stations.push(station);
    await until('relay', () => station.state() === 'online');
    const open = async (where, url) => {
      const one = await (await where.browser.newContext({ permissions: ['camera', 'microphone'] })).newPage();
      one.on('pageerror', error => console.log('page error', error.message));
      await one.addInitScript(camera);
      await one.goto(`http://127.0.0.1:8080${url}`);
      return one;
    };
    const learner = await open(home, '/learner'), tutor = await open(away, '/tutor' + await station.invite());
    await moving(learner, 'tutor'); await moving(tutor, 'learner');
    return { station, learner, tutor, close: async () => { await learner.context().close(); await tutor.context().close(); await station.close(); stations.pop(); } };
  }

  // 1. Two networks that cannot reach each other
  let one = await lesson();
  results.openNetworks = { learner: await kinds(one.learner), tutor: await kinds(one.tutor) };
  assert.ok(!Object.values(results.openNetworks).flat().includes('relay'));
  await one.close();

  // 2. The tutor's network allows only signaling and TURN. Nothing in the page asks for it.
  for (const [protocol, port] of [['udp', '3478'], ['tcp', '7880']]) away.route('iptables', '-A', 'FORWARD', '-s', away.subnet + '.0/24', '-p', protocol, '!', '--dport', port, '-j', 'DROP');
  const started = Date.now();
  one = await lesson();
  results.restrictedNetwork = { learner: await kinds(one.learner), tutor: await kinds(one.tutor), secondsUntilBothSaw: (Date.now() - started) / 1000 };
  assert.deepEqual(results.restrictedNetwork.tutor, ['relay']);
  assert.ok(!results.restrictedNetwork.learner.includes('relay'));
  await one.close();
  away.route('iptables', '-F', 'FORWARD');

  // 3. A recording with consent, checked against the time of the checkpoint
  run('egress', '--network', `${TAG}-public`, '--ip', '203.0.113.22', '--cap-add', 'SYS_ADMIN', '--shm-size', '1g', '-v', `${out}/files:/out`,
    '-e', 'EGRESS_CONFIG_BODY=' + JSON.stringify({ api_key: key, api_secret: secret, ws_url: `ws://${PUBLIC}:7880`, redis: { address: '203.0.113.20:6379' }, cpu_cost: { room_composite_cpu_cost: 2 } }), IMAGES.egress);
  await wait(8000);
  one = await lesson({ output: { file: '/out/lesson.mp4', rtmp: ['rtmp://203.0.113.21:1935/live/lesson'] } });
  const { station, learner, tutor } = one;
  await tutor.getByRole('button', { name: 'Allow recording' }).click();
  await wait(1500);
  assert.equal((await rooms.recordings(station.room)).length, 0, 'one person agreeing starts nothing');
  await learner.getByRole('button', { name: 'Allow recording' }).click();
  await learner.getByTestId('recording').waitFor(); await tutor.getByTestId('recording').waitFor();
  const info = async () => (await rooms.recordings(station.room))[0];
  await until('recording', async () => /ACTIVE|^1$/.test(String((await info()).status)), 90);
  await wait(6000);
  await tutor.getByRole('button', { name: 'Ask the question' }).click();
  await learner.locator('.checkpoint-quiz').waitFor();
  const flash = "window.color = '#00ff00'; Date.now()";
  const turned = [await learner.evaluate(flash), await tutor.evaluate(flash)][0];
  const probe = docker('run', '--rm', '--network', `${TAG}-public`, '--entrypoint', 'ffprobe', 'bluenviron/mediamtx:1.23.0-ffmpeg', '-v', 'error', '-show_entries', 'stream=codec_name,width,height', '-of', 'json', 'rtmp://203.0.113.21:1935/live/lesson');
  results.rtmp = JSON.parse(probe).streams.map(row => row.codec_name + (row.width ? ` ${row.width}x${row.height}` : ''));
  await wait(5000);
  // The learner changes their mind. That alone stops it.
  await learner.getByRole('button', { name: 'Stop recording me' }).click();
  await tutor.getByTestId('recording').waitFor({ state: 'detached' });
  const done = await until('recording to finish', async () => { const row = await info(); return /COMPLETE|FAILED|ABORTED|^[345]$/.test(String(row.status)) && row; }, 90);
  assert.match(String(done.status), /COMPLETE|^3$/, JSON.stringify(done));
  const file = (done.file_results ?? done.fileResults)[0], from = Number(BigInt(file.started_at ?? file.startedAt) / 1_000_000n);
  // The first frame that is mostly green
  const video = path.join(out, 'files', readdirSync(path.join(out, 'files')).find(row => row.endsWith('.mp4')));
  const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', video, '-vf', 'fps=30,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1e8 });
  let green = -1;
  for (let index = 0; index < pixels.length / 3 && green < 0; index += 1) if (pixels[index * 3 + 1] > 60 && pixels[index * 3 + 1] > pixels[index * 3 + 2] * 1.5) green = index;
  assert.ok(green > 0, 'the change of color is in the recording');
  const asked = station.timeline.find(row => row.event === 'asked').at;
  results.recording = { status: done.status, startedAtField: file.started_at ?? file.startedAt, durationField: file.duration, checkpointAtSeconds: (asked - from) / 1000, colorChangedAtSeconds: (turned - from) / 1000, colorSeenAtSeconds: green / 30 };
  assert.ok(Math.abs(results.recording.colorSeenAtSeconds - results.recording.colorChangedAtSeconds) < 1.5, JSON.stringify(results.recording));
  await one.close();
  console.log(JSON.stringify(results, null, 2));
} catch (error) {
  console.error(error, JSON.stringify(results, null, 2));
  for (const name of ['livekit', 'egress']) try { console.log(`--- ${name}\n` + execFileSync('sh', ['-c', `docker logs --tail 60 ${TAG}-${name} 2>&1`], { encoding: 'utf8' }).split('\n').map(line => line.slice(0, 400)).join('\n')); } catch { /* it never started */ }
  process.exitCode = 1;
} finally {
  for (const station of stations) await station.close();
  clean();
  process.exit();
}
