// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { rehearsalScript, settleScript } from './pageRehearsal.mjs';

const real = { fetch: null, send: null, play: null, muted: new Map() };
class AudioNode { connect(to) { this.to = to; return to; } }
class AudioDestinationNode extends AudioNode {}

beforeEach(() => {
  real.fetch = window.fetch = vi.fn(async () => 'answered');
  real.send = WebSocket.prototype.send = vi.fn();
  real.play = HTMLMediaElement.prototype.play = vi.fn(async () => {});
  real.muted = new Map();
  Object.defineProperty(HTMLMediaElement.prototype, 'muted', { configurable: true, get() { return real.muted.get(this) ?? false; }, set(value) { real.muted.set(this, value); } });
  Object.assign(window, { AudioNode, AudioDestinationNode });
  delete AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to) { this.to = to; return to; };
  navigator.sendBeacon = vi.fn(() => true);
});
const begin = answers => window.eval(rehearsalScript(answers));

it('lets a page read, and stops what would change something', async () => {
  begin();
  expect(await window.fetch('/api/v1/a')).toBe('answered');
  await expect(window.fetch('/api/v1/a', { method: 'post' })).rejects.toThrow('only looked at');
  await expect(window.fetch({ url: '/api/v1/b', method: 'PUT' })).rejects.toThrow();
  const beacon = navigator.sendBeacon('/api/v1/c', 'x');
  const asked = new XMLHttpRequest(), failed = new Promise(done => { asked.onerror = done; });
  asked.open('DELETE', '/api/v1/d');
  asked.send();
  await failed;
  expect(beacon).toBe(true);
  expect(real.fetch).toHaveBeenCalledTimes(1);
  expect(window.__daysideStopped).toEqual(['POST /api/v1/a', 'PUT /api/v1/b', 'POST /api/v1/c', 'DELETE /api/v1/d']);
});

it('lets a request with a made-up answer go on to the app', async () => {
  begin({ '/api/v1/a': { n: 1 } });
  expect(await window.fetch('/api/v1/a?x=1', { method: 'POST' })).toBe('answered');
});

it('sends only what a page needs to hear live messages', () => {
  begin();
  const say = data => WebSocket.prototype.send.call({}, data);
  say('{"type":"ping"}');
  say('{"type":"bus_command","action":"subscribe"}');
  say('{"topic":"lights","on":true}');
  say('not json');
  expect(real.send).toHaveBeenCalledTimes(2);
  expect(window.__daysideStopped).toEqual(['LIVE lights', 'LIVE other']);
});

it('makes no sound, and tells the page what it asked for', () => {
  begin();
  const song = document.createElement('audio');
  song.muted = false;
  song.play();
  expect(real.muted.get(song)).toBe(true);
  expect(song.muted).toBe(false);
  const byItself = document.createElement('audio');
  byItself.autoplay = true;
  expect([byItself.autoplay, real.muted.get(byItself)]).toEqual([true, true]);
  const speaker = new AudioDestinationNode(), gate = new AudioNode(), tone = new AudioNode();
  gate.gain = { value: 1 };
  speaker.context = { createGain: () => gate };
  expect(tone.connect(speaker)).toBe(speaker);
  expect([tone.to, gate.to, gate.gain.value]).toEqual([gate, speaker, 0]);
});

it('says when the page is still, and that it is no rehearsal when nothing was stopped there', async () => {
  delete window.__daysideStopped;
  expect(await window.eval(settleScript())).toEqual({ settled: true, stopped: null });
  begin();
  expect(await window.eval(settleScript())).toEqual({ settled: true, stopped: [] });
});
