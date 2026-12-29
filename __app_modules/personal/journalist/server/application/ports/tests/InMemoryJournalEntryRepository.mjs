import { IJournalEntryRepository } from '../IJournalEntryRepository.mjs';

/** A journal held in memory. Proves that the port says enough. */
export class InMemoryJournalEntryRepository extends IJournalEntryRepository {
  #conversations = new Map();
  #refuse;

  constructor({ refuse = false } = {}) { super(); this.#refuse = refuse; }

  #rows(conversationId) { return this.#conversations.get(conversationId) ?? []; }

  async saveMessage(message, { at = new Date() } = {}) {
    if (this.#refuse) throw new Error('Not kept');
    const { messageId: id, chatId, role, text: content, senderId, senderName } = message;
    const row = { id, role, content, senderId, senderName, timestamp: at.toISOString() };
    this.#conversations.set(chatId, [...this.#rows(chatId), row].sort((a, b) => a.timestamp.localeCompare(b.timestamp)));
    return row;
  }

  async findById(messageId, conversationId) { return this.#rows(conversationId).find((row) => row.id === messageId) ?? null; }
  async findAll(conversationId) { return [...this.#rows(conversationId)]; }
  async findByDateRange(conversationId, start, end) {
    return this.#rows(conversationId).filter(({ timestamp }) => timestamp.slice(0, 10) >= start && timestamp.slice(0, 10) <= end);
  }
  async findRecent(conversationId, days) {
    return this.#rows(conversationId).filter(({ timestamp }) => Date.parse(timestamp) >= Date.now() - days * 86_400_000);
  }
  async getMessageHistory(conversationId, limit) {
    return this.#rows(conversationId).slice(-limit).map((row) => ({ ...row, text: row.content }));
  }
  async getRecentBotMessages(conversationId, limit) {
    return this.#rows(conversationId).filter((row) => row.senderId === 'bot').slice(-limit).map((row) => ({ ...row, messageId: row.id, text: row.content }));
  }
  async delete(messageId, conversationId) {
    this.#conversations.set(conversationId, this.#rows(conversationId).filter((row) => row.id !== messageId));
  }
  async findForOwner() { return []; }
}
