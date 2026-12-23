import { INotificationChannel } from '#apps/notification/ports/INotificationChannel.mjs';

/** Stands in for a real channel in a synthetic installation: keeps the message, delivers nothing. */
export class CapturedNotificationAdapter extends INotificationChannel {
  #channel;
  #record;

  constructor({ channel, record }) {
    super();
    this.#channel = channel;
    this.#record = record;
  }

  get channel() { return this.#channel; }

  async send(intent) {
    const entry = this.#record({ kind: 'notification', channel: this.#channel, recipient: intent.recipient?.username ?? null,
      category: intent.category, urgency: intent.urgency, title: intent.title, body: intent.body });
    return { delivered: true, channelId: `captured-${entry.seq}` };
  }
}
