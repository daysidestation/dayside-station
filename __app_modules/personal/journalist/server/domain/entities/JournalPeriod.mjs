/**
 * JournalPeriod Entity
 * @module journalist/domain/entities/JournalPeriod
 *
 * What a person told the journal in one part of one day, put together from
 * conversation messages. The page a person edits is JournalDocument.
 */

import { EntrySource, isValidEntrySource } from "../value-objects/EntrySource.mjs";
import { ValidationError } from '#domains/core/errors/index.mjs';

/** A timestamp without an offset is already local; one with an offset is read in the given zone. */
function localHour(timestamp, timezone) {
  const local = /^\d{4}-\d{2}-\d{2}[T ](\d{2}):[\d:.]+$/.exec(timestamp);
  if (local) return Number(local[1]);
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', hourCycle: 'h23' }).format(new Date(timestamp)));
}

function periodOf(hour) {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 21) return 'evening';
  return 'night';
}

/**
 * @typedef {Object} EntryAnalysis
 * @property {string[]} themes - Key themes identified
 * @property {string} sentiment - Overall sentiment
 * @property {string[]} insights - AI-generated insights
 * @property {string} [therapistNote] - Therapist-style analysis
 */

/**
 * JournalPeriod entity
 */
export class JournalPeriod {
  #uuid;
  #chatId;
  #date;
  #period;
  #text;
  #source;
  #transcription;
  #analysis;
  #createdAt;

  /**
   * @param {object} props
   */
  constructor(props) {
    if (!props.chatId) throw new ValidationError('chatId is required');
    if (!props.date) throw new ValidationError('date is required');
    if (typeof props.text !== 'string') throw new ValidationError('text must be a string');

    const source = props.source || EntrySource.TEXT;
    if (!isValidEntrySource(source)) {
      throw new ValidationError(`Invalid entry source: ${source}`);
    }

    const period = props.period || 'afternoon';
    if (!['morning', 'afternoon', 'evening', 'night'].includes(period)) {
      throw new ValidationError(`Invalid period: ${period}`);
    }

    if (!props.createdAt) throw new ValidationError('createdAt is required');

    if (!props.uuid) throw new ValidationError('uuid is required');
    this.#uuid = props.uuid;
    this.#chatId = props.chatId;
    this.#date = props.date;
    this.#period = period;
    this.#text = props.text;
    this.#source = source;
    this.#transcription = props.transcription || null;
    this.#analysis = props.analysis ? Object.freeze(props.analysis) : null;
    this.#createdAt = props.createdAt;

    Object.freeze(this);
  }

  // ==================== Getters ====================

  get uuid() {
    return this.#uuid;
  }
  get chatId() {
    return this.#chatId;
  }
  get date() {
    return this.#date;
  }
  get period() {
    return this.#period;
  }
  get text() {
    return this.#text;
  }
  get source() {
    return this.#source;
  }
  get transcription() {
    return this.#transcription;
  }
  get analysis() {
    return this.#analysis ? { ...this.#analysis } : null;
  }
  get createdAt() {
    return this.#createdAt;
  }

  // ==================== Computed Properties ====================

  /**
   * Check if entry is from voice
   * @returns {boolean}
   */
  get isVoice() {
    return this.#source === EntrySource.VOICE;
  }

  /**
   * Check if entry has analysis
   * @returns {boolean}
   */
  get hasAnalysis() {
    return this.#analysis !== null;
  }

  /**
   * Get word count
   * @returns {number}
   */
  get wordCount() {
    return this.#text.split(/\s+/).filter((w) => w.length > 0).length;
  }

  // ==================== Mutation Methods ====================

  /**
   * Add analysis to entry
   * @param {EntryAnalysis} analysis
   * @returns {JournalPeriod}
   */
  withAnalysis(analysis) {
    return new JournalPeriod({
      uuid: this.#uuid,
      chatId: this.#chatId,
      date: this.#date,
      period: this.#period,
      text: this.#text,
      source: this.#source,
      transcription: this.#transcription,
      analysis,
      createdAt: this.#createdAt,
    });
  }

  /**
   * Update text
   * @param {string} text
   * @returns {JournalPeriod}
   */
  withText(text) {
    return new JournalPeriod({
      uuid: this.#uuid,
      chatId: this.#chatId,
      date: this.#date,
      period: this.#period,
      text,
      source: this.#source,
      transcription: this.#transcription,
      analysis: this.#analysis,
      createdAt: this.#createdAt,
    });
  }

  // ==================== Factory Methods ====================

  /**
   * Create a new journal entry
   * @param {object} props
   * @returns {JournalPeriod}
   */
  static create(props) {
    return new JournalPeriod(props);
  }

  /**
   * Group a day's messages into the parts of that day.
   *
   * The same messages always give the same IDs: `{chatId}:{date}:{period}`.
   * The part of the day is read in `timezone`, never in the server's own zone.
   * @param {import('./ConversationMessage.mjs').ConversationMessage[]} messages
   * @param {string} date - The local day the messages belong to, YYYY-MM-DD
   * @param {{ timezone: string, botName?: string }} options
   * @returns {JournalPeriod[]}
   */
  static fromMessages(messages, date, { timezone, botName = 'Journalist' } = {}) {
    if (!timezone) throw new ValidationError('timezone is required');
    const byPeriod = new Map();
    for (const message of messages.filter((m) => !m.isFromBot(botName))) {
      const period = periodOf(localHour(message.timestamp, timezone));
      byPeriod.set(period, [...(byPeriod.get(period) ?? []), message]);
    }
    return [...byPeriod].map(([period, group]) => new JournalPeriod({
      uuid: `${group[0].chatId}:${date}:${period}`,
      chatId: group[0].chatId,
      date,
      period,
      text: group.map((m) => m.text).join('\n\n'),
      source: EntrySource.TEXT,
      createdAt: group[0].timestamp,
    }));
  }

  /**
   * Create from plain object
   * @param {object} data
   * @returns {JournalPeriod}
   */
  static from(data) {
    return new JournalPeriod(data);
  }
}

export default JournalPeriod;
