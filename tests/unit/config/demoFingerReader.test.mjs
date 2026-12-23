import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { fingersWanted, startReader } from '../../../tools/config/demo-finger-reader.mjs';

const NOW = Date.parse('2026-12-22T20:00:10Z');
const intent = (over = {}) => ({
  id: 'a', state: 'open', parties: ['mickey'], confirmed: [],
  createdAt: '2026-12-22T20:00:00Z', expiresAt: '2026-12-22T20:01:00Z', ...over,
});

describe('who the demo reader touches for', () => {
  it('touches for the named person, and for the next one in a two-person gift', () => {
    expect(fingersWanted({ a: intent() }, NOW)).toEqual([{ id: 'a', person: 'mickey' }]);
    expect(fingersWanted({ a: intent({ parties: ['mickey', 'winnie'], confirmed: ['mickey'] }) }, NOW))
      .toEqual([{ id: 'a', person: 'winnie' }]);
  });
  it('leaves alone what is over, too new, or open to anyone', () => {
    expect(fingersWanted({
      a: intent({ state: 'cancelled' }), b: intent({ expiresAt: '2026-12-22T20:00:05Z' }),
      c: intent({ createdAt: '2026-12-22T20:00:09Z' }), d: intent({ parties: ['*'] }),
    }, NOW)).toEqual([]);
    expect(fingersWanted(null, NOW)).toEqual([]);
  });
});

describe('the reader', () => {
  let dir; let reader;
  afterEach(() => { reader?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const household = (marker) => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finger-'));
    const write = (file, value) => {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), stringify(value));
    };
    if (marker) write('demo-seed.marker', 'x');
    write('users/mickey/profile.yml', { identities: { fingerprints: [{ id: 'demo-finger-mickey' }] } });
    write('household/apps/economy/market/state/intents.yml', { a: intent() });
  };

  it('sends the message a real reader sends, and not twice in a row', () => {
    household(true);
    const send = vi.fn();
    class Socket { readyState = 1; send = send; addEventListener() {} close() {} }
    let at = NOW;
    reader = startReader({ dataDir: dir, url: 'ws://x', WebSocketClass: Socket, now: () => at, log() {} });
    reader.look(); reader.look(); at += 500; reader.look();
    expect(send.mock.calls.map(([m]) => JSON.parse(m)))
      .toEqual([{ topic: 'biometric.scan', modality: 'fingerprint', matched: true, uuid: 'demo-finger-mickey' }]);
    at += 2000; reader.look();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('connects again after the server refused it, though the refused socket still says "connecting"', () => {
    household(true);
    const opened = [];
    class Socket {
      constructor() { this.readyState = 0; this.on = {}; opened.push(this); }
      addEventListener(name, fn) { this.on[name] = fn; }
      close() {}
    }
    reader = startReader({ dataDir: dir, url: 'ws://x', WebSocketClass: Socket, now: () => NOW, log() {} });
    reader.look(); reader.look();
    expect(opened).toHaveLength(1);
    opened[0].on.error(); reader.look();
    expect(opened).toHaveLength(2);
  });

  it('refuses a household that is not the demo', () => {
    household(false);
    expect(() => startReader({ dataDir: dir, url: 'ws://x' })).toThrow('not a demo household');
  });
});
