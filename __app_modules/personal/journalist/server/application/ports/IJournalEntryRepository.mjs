/**
 * Where a journal conversation is kept, message by message.
 * @module journalist/application/ports/IJournalEntryRepository
 *
 * Every operation is scoped to one conversation: a message ID is only looked up
 * inside the conversation it is asked for. A stored message is a plain row
 * `{ id, role, content, senderId, senderName, timestamp }`.
 */

const missing = (name) => { throw new Error(`IJournalEntryRepository.${name} not implemented`); };

export class IJournalEntryRepository {
  /**
   * Keep one message. Resolves with the stored row only once it is kept, and
   * rejects when it could not be: a caller may tell a client "saved" on it.
   * @param {Object} message - Carries its conversation in `chatId`
   * @param {{ at?: Date }} [_options] - When the message was made, if not now
   */
  async saveMessage(_message, _options) { missing('saveMessage'); }
  /** The message with this ID in this conversation, or null. */
  async findById(_messageId, _conversationId) { missing('findById'); }
  /** All messages, oldest first. */
  async findAll(_conversationId) { missing('findAll'); }
  /** Messages dated from `startDate` to `endDate` (YYYY-MM-DD, both included), oldest first. */
  async findByDateRange(_conversationId, _startDate, _endDate) { missing('findByDateRange'); }
  /** Messages of the last `days` days, oldest first. */
  async findRecent(_conversationId, _days) { missing('findRecent'); }
  /** The last `limit` messages, oldest first, each with its words in `text`. */
  async getMessageHistory(_conversationId, _limit) { missing('getMessageHistory'); }
  /** The last `limit` messages the bot sent, oldest first, each with `messageId` and `text`. */
  async getRecentBotMessages(_conversationId, _limit) { missing('getRecentBotMessages'); }
  async delete(_messageId, _conversationId) { missing('delete'); }
  /** Rows `{ date, text, period }` read through the owner's personal store, for export. */
  async findForOwner(_personal, _startDate) { missing('findForOwner'); }

  // Two facts a repository may not have. Callers go on without them.
  /** The username behind a conversation, or null. */
  getUsername(_conversationId) { return null; }
  /** A bot message with its `foreignKey`, or null. */
  async getMessageById(_conversationId, _messageId) { return null; }
}

/** Can this repository keep an entry and find it again? Asked before an entry is accepted. */
export function canKeepEntries(repository) {
  return typeof repository?.saveMessage === 'function' && typeof repository?.findById === 'function';
}

export default IJournalEntryRepository;
