// @vitest-environment dayside-dom
/**
 * J14-C: what the page sends and what the Android app reads are two files in two languages.
 * The Java side is read here as text: the examples its own test accepts and refuses are the fixtures,
 * and its patterns and field names judge what the page sends. No Android build is involved.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { launchAndroidTarget, launchApp, launchIntent, startApplication } from './kioskBridge.js';

vi.mock('./logging/Logger.js', () => {
  const log = { debug() {}, info() {}, warn() {}, error() {}, sampled() {} };
  return { default: () => ({ child: () => log }) };
});

const root = fileURLToPath(new URL('../../../__capabilities/app-launcher/android/app-launcher/payload/src/', import.meta.url));
const at = 'java/dev/daysidestation/dayside/cap/applauncher/';
const main = readFileSync(`${root}main/${at}LaunchRequest.java`, 'utf8');
const examples = readFileSync(`${root}test/${at}LaunchRequestTest.java`, 'utf8');

/** A Java string literal, or several joined with +, as its value. */
const javaText = source => [...source.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(([literal]) => JSON.parse(literal)).join('');
const body = name => examples.slice(examples.indexOf(`void ${name}(`)).split(/\n {4}}\n/)[0];
const accepted = [...examples.matchAll(/(?<!static LaunchRequest )\bparse\(((?:"(?:[^"\\]|\\.)*"|[\s+])+)\)/g)].map(([, text]) => JSON.parse(javaText(text)));
const refusedList = name => [...body(name).match(/new String\[\] \{([\s\S]*?)\}\) \{/)[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(([literal]) => JSON.parse(literal));
const pattern = name => new RegExp(`^(?:${javaText(main.match(new RegExp(`Pattern ${name} = Pattern\\.compile\\(([^;]*)\\);`))[1])})$`);

let sent, answer;
beforeEach(() => {
  sent = [];
  answer = true;
  globalThis.dayside = { launch: text => { sent.push(JSON.parse(text)); return answer; } };
});
afterEach(() => { delete globalThis.dayside; });

/** Sends one request the way a page does, by the call that fits its shape. */
function send(request) {
  if (request.intent) return launchAndroidTarget({ action: /action=([^;]+);/.exec(request.intent)?.[1] });
  if (request.extras) return launchIntent(request.package, request.activity, request.extras);
  return request.activity ? startApplication(request.package, request.activity) : launchApp(request.package);
}

describe('the page and LaunchRequest.java (J14-C)', () => {
  it('finds the Java examples', () => {
    expect(accepted).toHaveLength(5);
    expect(refusedList('rejectsWhatItCannotStartSafely').length).toBeGreaterThan(10);
  });

  it('sends every accepted Java example that has no extras exactly as Java reads it', () => {
    const plain = accepted.filter(request => !request.extras);
    for (const request of plain) expect(send(request)).toBe(true);
    expect(sent).toEqual(plain);
  });

  it('sends an example with extras as an intent URI, never as fields beside one', () => {
    const [request] = accepted.filter(row => row.extras);
    expect(send(request)).toBe(true);
    expect(Object.keys(sent[0])).toEqual(['intent']);
    const fields = sent[0].intent.split(';');
    expect(fields).toContain(`component=${request.package}/${request.activity}`);
    for (const [key, value] of Object.entries(request.extras)) {
      expect(key).toMatch(pattern('EXTRA_KEY'));
      expect(decodeURIComponent(fields.find(field => field.startsWith(`S.${key}=`)).slice(key.length + 3))).toBe(value);
    }
  });

  it('sends only fields Java reads, in one of its two forms', () => {
    const read = new Set([...main.matchAll(/o\.opt(?:JSONObject)?\("(\w+)"\)/g)].map(([, name]) => name));
    expect([...read].sort()).toEqual(['action', 'activity', 'extras', 'intent', 'package']);
    launchApp('com.example.stream');
    startApplication('com.example.stream', 'com.example.stream.Main$Inner');
    launchAndroidTarget({ package: 'com.example.stream' });
    launchAndroidTarget({ package: 'com.example.stream', activity: 'com.example.stream.Main' });
    launchAndroidTarget({ action: 'android.settings.SETTINGS', package: 'com.example.stream', activity: 'com.example.stream.Main' });
    launchIntent('com.example.stream', 'com.example.stream.Main', { ROM: 'a;SEL;scheme=file;b' });
    expect(sent).toHaveLength(6);
    for (const request of sent) {
      for (const name of Object.keys(request)) expect(read).toContain(name);
      if (!request.intent) {
        expect(request.package).toMatch(pattern('PACKAGE'));
        if (request.activity) expect(request.activity).toMatch(pattern('CLASS'));
        continue;
      }
      expect(Object.keys(request)).toEqual(['intent']);
      // The rules of checkIntentUri: a whole URI with no data, no selector and no scheme.
      expect(request.intent).toMatch(/^intent:#Intent;.*;end$/);
      expect(request.intent.split(';').filter(field => field === 'SEL' || /^scheme=/i.test(field))).toEqual([]);
    }
    // An action wins over a component.
    expect(sent[4]).toEqual({ intent: 'intent:#Intent;action=android.settings.SETTINGS;end' });
  });

  it('reports false when the app refuses, for every example Java refuses that a page could send', () => {
    answer = false;
    const refused = refusedList('rejectsWhatItCannotStartSafely').map(text => JSON.parse(text))
      .filter(request => typeof request.package === 'string' && !request.intent && Object.values(request.extras ?? {}).every(value => typeof value === 'string'));
    expect(refused.length).toBeGreaterThan(3);
    for (const request of refused) expect([request, send(request)]).toEqual([request, false]);
  });
});
