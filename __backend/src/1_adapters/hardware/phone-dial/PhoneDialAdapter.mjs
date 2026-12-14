/**
 * PhoneDialAdapter translates a Grandstream ATA's UDP syslog into handset
 * activity and complete dials. The syslog carries SIP account details, so a
 * datagram is never logged, stored, or passed on.
 *
 * The ATA has one syslog destination. Send it directly to this listener.
 * A collector may forward the same stream, but must not retain raw SIP logs.
 *
 * @module adapters/hardware/phone-dial/PhoneDialAdapter
 */
import { createHash, randomUUID } from 'node:crypto';
import dgram from 'node:dgram';

const OUTGOING_INVITE = /^(?:[^\r\n]*?\s)?(?:SIPStack\((\d+)\)::)?snd_message:\(\d+\)[ \t]*INVITE sips?:((?:[\d*]|%2a)+)(?:%23|#)?@[^\s]+\s+SIP\/2\.0\b/i;
const SIP_CALL_ID = /^(?:Call-ID|i)[ \t]*:[ \t]*(\S{1,256})[ \t]*\r?$/im;
const SIP_RETRY_MS = 120_000;
const MAX_TRACKED_INVITES = 1024;
const MAX_TRACKED_HANDSETS = 64;

function outgoingDial(text, prefix) {
  const match = OUTGOING_INVITE.exec(text);
  if (!match) return null;
  const number = match[2].replace(/%2a/gi, '*');
  if (!number.startsWith(prefix) || number.length === prefix.length) return null;
  return { port: match[1] ?? '0', code: number.slice(prefix.length) };
}

/** The sequence dialed after the reader prefix, once the ATA sends an INVITE. */
export function dialedCode(text, prefix = '') {
  return outgoingDial(text, prefix)?.code ?? null;
}

function handsetActivity(text) {
  const hook = /EventManager::run: Dispatching event \d+ \(PHONE_(OFF|ON)_HOOK\) on port (\d+):\d+\b/.exec(text);
  if (hook) return { type: hook[1] === 'OFF' ? 'off_hook' : 'on_hook', port: hook[2] };
  const tone = /ATACtrl::playDialTone, port (\d+)\b/.exec(text);
  if (tone) return { type: 'dial_tone', port: tone[1] };
  // The capture reports each physical key twice, with sources 0 and 1.
  // Selecting source 0 also preserves consecutive presses of the same key.
  const digit = /Nuvoton::run\(\), DTMF_DIGIT event received on port (\d+):\d+, digit \d+, mapped to ([\d*#]), local 1, network 0, source 0\b/.exec(text);
  return digit ? { type: 'digit', port: digit[1], symbol: digit[2] } : null;
}

function remember(map, key, value, limit) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value);
}

const newSession = () => ({ id: randomUUID(), digitCount: 0, enteredNumber: '', submitted: false });

export class PhoneDialAdapter {
  #port; #prefix; #host; #onCode; #onActivity; #logger; #createSocket; #now; #repeatWindowMs;
  #socket = null;
  #handsets = new Map();
  #seen = new Map();

  constructor({ port, prefix = '', host = null, onCode, onActivity, logger = console,
    createSocket = () => dgram.createSocket('udp4'), now = Date.now, repeatWindowMs = 64_000 }) {
    this.#port = port;
    this.#prefix = prefix;
    this.#host = host;
    this.#onCode = onCode;
    this.#onActivity = onActivity;
    this.#logger = logger;
    this.#createSocket = createSocket;
    this.#now = now;
    this.#repeatWindowMs = repeatWindowMs;
  }

  start() {
    this.#socket = this.#createSocket();
    this.#socket.on('error', (err) => {
      this.#logger.error?.('phone.dial.socket_error', { port: this.#port, error: err.message });
      this.stop();
    });
    this.#socket.on('message', (buf, from) => this.#receive(buf, from));
    this.#socket.bind(this.#port, () => this.#logger.info?.('phone.dial.listening', { port: this.#port }));
    this.#socket.unref?.();
  }

  stop() {
    try { this.#socket?.close(); } catch { /* already closed */ }
    this.#socket = null;
    this.#handsets.clear();
    this.#seen.clear();
  }

  #receive(buf, from) {
    if (this.#host && from?.address !== this.#host) return;
    const text = buf.toString('utf8');
    const address = from?.address ?? '';
    const dial = outgoingDial(text, this.#prefix);
    if (dial) {
      this.#submit(`${address}:${dial.port}`, dial.code, SIP_CALL_ID.exec(text)?.[1]);
      return;
    }

    const activity = handsetActivity(text);
    if (!activity) return;
    const { port, type } = activity;
    const handset = `${address}:${port}`;
    let session = this.#handsets.get(handset);
    if (type === 'off_hook') {
      if (session) return;
      session = newSession();
      remember(this.#handsets, handset, session, MAX_TRACKED_HANDSETS);
    }
    if (!session) return;
    if (type === 'digit') {
      session.digitCount++;
      if (!session.submitted && activity.symbol !== '#' && session.enteredNumber.length < 128) {
        session.enteredNumber += activity.symbol;
      }
    }
    if (type === 'on_hook') this.#handsets.delete(handset);
    this.#publish(type, session);
  }

  #submit(handset, code, callId) {
    const now = this.#now();
    if (callId) {
      // Keep only a digest. A Call-ID may include an address or account field.
      const key = `invite:${handset}:${createHash('sha256').update(callId).digest('base64url')}`;
      const last = this.#seen.get(key) ?? -Infinity;
      if (now - last <= SIP_RETRY_MS) return;
      remember(this.#seen, key, now, MAX_TRACKED_INVITES);
    }
    const session = this.#handsets.get(handset);
    const dialKey = `code:${handset}:${code}`;
    if (session?.submitted) return;
    // A retry without SIP headers can overlap the next pickup. Within its
    // retry window require the new handset session to corroborate the number.
    // The keypad sequence is discarded on submission or hangup, and no key
    // symbols are forwarded to feedback.
    const lastDial = this.#seen.get(dialKey) ?? -Infinity;
    if (!callId && now - lastDial <= this.#repeatWindowMs &&
        session?.enteredNumber !== this.#prefix + code) return;
    remember(this.#seen, dialKey, now, MAX_TRACKED_INVITES);
    const attempt = session ?? newSession();
    attempt.submitted = true;
    attempt.enteredNumber = '';
    const submitted = this.#publish('submitted', attempt);
    this.#logger.info?.('phone.dial.code', { code });
    Promise.resolve()
      .then(() => this.#onCode(code, submitted))
      .catch((err) => this.#logger.error?.('phone.dial.handler_failed', { code, error: err.message }));
  }

  #publish(type, session) {
    const activity = Object.freeze({ type, sessionId: session.id, digitCount: session.digitCount });
    this.#logger.debug?.('phone.dial.activity', activity);
    try {
      Promise.resolve(this.#onActivity?.(activity))
        .catch(() => this.#logger.warn?.('phone.dial.activity_handler_failed', { type }));
    } catch {
      this.#logger.warn?.('phone.dial.activity_handler_failed', { type });
    }
    return activity;
  }
}

export default PhoneDialAdapter;
