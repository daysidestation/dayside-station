/**
 * AnswerCarReply: a spoken reply to a Dayside Station message in the car (Android Auto),
 * answered by the household agent in the same conversation.
 *
 * The reply arrives as a notification press with action CAR_REPLY, proven by the
 * phone's device key over a nonce issued with the message (so only that phone, for
 * that message, can answer). The agent runs as the `car` satellite, whose scopes are
 * the household's to set in concierge.yml. Its answer goes back to the same phone as
 * the next car message, read aloud, and carries the next reply nonce.
 *
 * Nothing the driver says is logged: only lengths and timings.
 */
export const CAR_REPLY_ACTION = 'CAR_REPLY';
export const CAR_SATELLITE_ID = 'car';
const MAX_REPLY = 500;
const MAX_SPOKEN = 240;
const CAR_TAG = 'car:daylight';

// The car hears it: one or two plain sentences.
const CAR_INSTRUCTION = 'You are answering by voice to someone driving. Answer in one or two short '
  + 'spoken sentences, in plain words: no lists, links, symbols or emoji. If you did something, say what.';

/** Text a voice can read: no links, markup or emoji, whole sentences, at most 240 characters. */
export function speakable(text) {
  const plain = String(text ?? '')
    .replace(/https?:\/\/\S+|www\.\S+/g, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/[#{}<>|`*_\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= MAX_SPOKEN) return plain;
  const cut = plain.slice(0, MAX_SPOKEN);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return end > 40 ? cut.slice(0, end + 1) : `${cut.slice(0, MAX_SPOKEN - 1).trimEnd()}…`;
}

export class AnswerCarReply {
  #runAgent; #findSatellite; #send; #recall; #clock; #logger;

  /**
   * @param {Object} deps
   * @param {(messages: Object[], context: Object) => Promise<{content?: string, output?: string}>} deps.runAgent
   * @param {(id: string) => Promise<Object|null>} deps.findSatellite
   * @param {(intent: Object) => Promise<unknown>} deps.sendNotification
   * @param {(notificationId: string) => (string|null)} [deps.recallMessage] the spoken text of the message answered
   */
  constructor({ runAgent, findSatellite, sendNotification, recallMessage = () => null, clock = { nowMs: () => Date.now() }, logger = null }) {
    if (typeof runAgent !== 'function') throw new TypeError('AnswerCarReply requires runAgent');
    if (typeof findSatellite !== 'function') throw new TypeError('AnswerCarReply requires findSatellite');
    if (typeof sendNotification !== 'function') throw new TypeError('AnswerCarReply requires sendNotification');
    this.#runAgent = runAgent;
    this.#findSatellite = findSatellite;
    this.#send = sendNotification;
    this.#recall = recallMessage;
    this.#clock = clock;
    this.#logger = logger;
  }

  matches(actionId) {
    return actionId === CAR_REPLY_ACTION;
  }

  async handle(press) {
    const deviceId = press?.actor?.deviceId ?? null;
    const username = press?.actor?.userId ?? press?.username ?? null;
    const reply = typeof press?.reply === 'string' ? press.reply.trim() : '';
    if (!deviceId || !username) return { ok: false, code: 'ACTOR_REQUIRED' };
    if (!reply || reply.length > MAX_REPLY) return { ok: false, code: 'REPLY_INVALID' };

    const started = this.#clock.nowMs();
    this.#logger?.info?.('car.reply.received', { deviceId, notificationId: press.notificationId, length: reply.length });
    const satellite = await this.#findSatellite(CAR_SATELLITE_ID);
    if (!satellite) {
      this.#logger?.warn?.('car.reply.no-satellite', { deviceId });
      await this.#speak({ username, deviceId, text: 'The car is not set up to talk to home yet.' });
      return { ok: false, code: 'CAR_SATELLITE_MISSING' };
    }

    const prior = this.#recall(press.notificationId);
    const messages = [
      { role: 'system', content: CAR_INSTRUCTION },
      ...(prior ? [{ role: 'assistant', content: prior }] : []),
      { role: 'user', content: reply },
    ];
    let answer = '';
    try {
      const result = await this.#runAgent(messages, { satellite, conversationId: `car:${deviceId}`, channel: 'car' });
      answer = speakable(result?.content ?? result?.output ?? '');
    } catch (error) {
      this.#logger?.warn?.('car.reply.agent-failed', { deviceId, error: error.message, ms: this.#clock.nowMs() - started });
      await this.#speak({ username, deviceId, text: 'I could not reach home. Try again in a minute.' });
      return { ok: false, code: 'AGENT_FAILED' };
    }
    if (!answer) answer = 'Done.';
    await this.#speak({ username, deviceId, text: answer });
    this.#logger?.info?.('car.reply.answered', { deviceId, ms: this.#clock.nowMs() - started, length: answer.length });
    return { ok: true };
  }

  async #speak({ username, deviceId, text }) {
    try {
      await this.#send({
        title: 'Dayside Station',
        body: text,
        category: 'household_alert',
        urgency: 'high',
        recipient: { username, deviceId },
        presentation: { tag: CAR_TAG, importance: 'high', channel: 'Daylight' },
        car: { mode: 'speak', spoken: text },
        dedupeKey: `car-answer:${deviceId}:${this.#clock.nowMs()}`,
        metadata: { username, deliveryRequired: 'push', source: 'car-reply' },
      });
    } catch (error) {
      this.#logger?.warn?.('car.reply.send-failed', { deviceId, error: error.message });
    }
  }
}

export default AnswerCarReply;
