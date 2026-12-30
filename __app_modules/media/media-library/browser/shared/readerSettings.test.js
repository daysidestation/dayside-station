// @vitest-environment node
// Text grows with the reader's own size, on every page: no style of the Library sets it in pixels.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@shared-contracts/media/errors.mjs';
import { failureReason, wordsOfReason } from '../cast/castCopy.js';

const BROWSER = join(dirname(fileURLToPath(import.meta.url)), '..');
// Linked packages are not ours. The filter editor, the TV's menu and the screen's surround have sizes of their own.
const OTHER = /^(?:node_modules|content-filter|menu|surround|provenance|admin)\//;
const styles = readdirSync(BROWSER, { recursive: true }).filter((name) => name.endsWith('.scss') && !OTHER.test(name));

// `clamp(20px, …)` and the like hold the text back as a plain size does; the size after `/` is a line height.
// `max(16px, 1rem)` only sets a floor and still grows.
const setsPixels = (line) => !/font-size: *max\([\d.]+px, *[\d.]+rem\)/.test(line)
  && /font-size:[^;]*\d(?:\.\d+)?px|font:[^;/]*\d(?:\.\d+)?px/.test(line);

describe('reader settings', () => {
  it('sees a size in pixels in every form', () => {
    for (const line of ['font-size: 14px;', 'font-size: clamp(20px, 4vw, 2rem);', 'font-size: min(1rem, 13.5px);', 'font: 600 14px/1.2 serif;']) expect(setsPixels(line), line).toBe(true);
    for (const line of ['font-size: clamp(1.25rem, 4vw, 2rem);', 'font: 600 1rem/20px serif;', 'letter-spacing: 1px;', 'font-size: max(16px, 1rem);']) expect(setsPixels(line), line).toBe(false);
  });

  it('finds the styles', () => expect(styles.length).toBeGreaterThan(10));

  it.each(styles)('%s sets no text in pixels', (name) => {
    const lines = readFileSync(join(BROWSER, name), 'utf8').split('\n');
    expect(lines.filter((line) => setsPixels(line))).toEqual([]);
  });
});

describe('less motion', () => {
  const read = (name) => readFileSync(join(BROWSER, name), 'utf8');
  it('no list scrolls smoothly for one who asked for less motion', () => {
    const scripts = readdirSync(BROWSER, { recursive: true }).filter((name) => /\.jsx?$/.test(name) && !/^node_modules\/|\.test\./.test(name));
    expect(scripts.filter((name) => /behavior: *['"]smooth['"]/.test(read(name)))).toEqual([]);
  });
  it.each(['menu/Menu.scss', 'menu/PlexViews.scss', 'share/ShareAcknowledgement.scss', 'share/ShareUpgradeFrame.scss', 'shell/MediaShell.scss'])('%s holds still', (name) => {
    expect(read(name)).toContain('@media (prefers-reduced-motion: reduce)');
  });
});

describe('why this device could not', () => {
  const PLAIN = 'Something went wrong. Try again.';
  it('says words, never a code', () => {
    expect(wordsOfReason('EMPTY_COLLECTION')).toBe('There is nothing in it to play.');
    expect(wordsOfReason('The file is missing')).toBe('The file is missing');
    expect(wordsOfReason(undefined)).toBeNull();
  });
  it('has words for every code of the shared contract', () => {
    for (const code of Object.values(ERROR_CODES)) {
      expect(wordsOfReason(code), code).toMatch(/^[A-Z].* .*\.$/);
      expect(wordsOfReason(code), code).not.toBe(PLAIN);
    }
  });
  it('says one plain sentence for a code it does not know', () => {
    for (const code of ['NEVER_HEARD_OF', 'some-new-reason', 'some_new_reason', 'unknown']) expect(wordsOfReason(code), code).toBe(PLAIN);
  });
  it('reads the code out of a refused request, and shows no address or status', () => {
    expect(wordsOfReason('HTTP 409: Conflict - {"ok":false,"error":"x","code":"DEVICE_BUSY"}')).toBe(wordsOfReason('DEVICE_BUSY'));
    expect(wordsOfReason('HTTP 500: Internal Server Error - {"error":"x"}')).toBe('The server could not do it. Try again.');
    expect(wordsOfReason('HTTP 502')).toBe('The server could not do it. Try again.');
    expect(wordsOfReason('HTTP 400: Bad Request')).toBe(PLAIN);
    expect(wordsOfReason('Network error: Failed to fetch')).toBe('Could not reach the server.');
    expect(wordsOfReason('network-error')).toBe('Could not reach the server.');
    expect(wordsOfReason('ack-timeout:abc-1')).toBe('It did not answer.');
  });
  it('says who may not, without advice that cannot help', () => {
    for (const reason of ['HTTP 401: Unauthorized', 'HTTP 403: Forbidden - {"error":"x"}', 'UNAUTHORIZED']) expect(wordsOfReason(reason), reason).toBe("You can't use this device from here.");
  });
  it('lets no address, stack or code of a program through', () => {
    for (const reason of ['connect ECONNREFUSED 192.0.2.7:8780', 'timeout', 'request timed out after 5000ms', 'connect ETIMEDOUT 192.0.2.7', 'socket hang up', 'getaddrinfo ENOTFOUND den.example']) {
      expect(wordsOfReason(reason), reason).toBe('It did not answer.');
    }
    for (const reason of ['Could not read http://192.0.2.7/x', 'failed at 192.0.2.7', 'den.local refused', 'TypeError: x is not a function', "Cannot read properties of undefined (reading 'id')", 'boom\n    at load (a.js:1:2)', 'failed with ERR_BAD_THING', '{"a":1}', 'see /var/log/x.log', '[object Object]']) {
      expect(wordsOfReason(reason), reason).toBe(PLAIN);
    }
    for (const reason of ['The file is missing', 'Nothing is playing there to move', "The speaker isn't playing", 'Not enough coins: 5 of 10', 'It started at 9:30. Try later.']) expect(wordsOfReason(reason), reason).toBe(reason);
    expect(failureReason({ targetId: 'speaker-red', error: 'connect ECONNREFUSED 192.0.2.7:80' }, 'failed', 'speaker')).toBe('It did not answer.');
  });
  it('says the same for another device', () => {
    expect(failureReason({ error: 'NEVER_HEARD_OF' }, 'failed', 'tv')).toBe(PLAIN);
    expect(failureReason({ error: 'HTTP 409: Conflict - {"code":"DEVICE_BUSY"}' }, 'failed', 'tv')).toBe(wordsOfReason('DEVICE_BUSY'));
  });
});
