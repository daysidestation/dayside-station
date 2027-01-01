/**
 * YamlMessageQueueRepository - YAML-based message queue persistence
 *
 * Implements IMessageQueueRepository port for message queue storage.
 * Data stored at: users/{username}/lifelog/journalist/queue.yml
 *
 * @module adapters/persistence/yaml
 */

import { nowTs24 } from '#system/utils/index.mjs';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';

import { IMessageQueueRepository } from "../../application/ports/IMessageQueueRepository.mjs";
import { MessageQueue } from '../../domain/entities/MessageQueue.mjs';
import { readJournalistRecord } from './readJournalistRecord.mjs';

const validQueue = data => isRecord(data) && Array.isArray(data.queue) && data.queue.every(isRecord);
const hasReceipt = row => Boolean(row.sentAt) || row.messageId != null;

function asRow(item) {
  if (isRecord(item)) return item;
  if (!(item instanceof MessageQueue)) throw new TypeError('Invalid queue item');
  // Entity fields are private. Spreading the instance would lose the question.
  const { uuid, chatId, timestamp, queuedMessage, choices, inline, foreignKey, messageId } = item;
  return { uuid, chatId, timestamp, queuedMessage, choices, inline, foreignKey, messageId };
}

export class YamlMessageQueueRepository extends IMessageQueueRepository {
  #dataService;
  #userResolver;
  #logger;

  /**
   * @param {Object} config
   * @param {Object} config.dataService - DataService for YAML I/O
   * @param {Object} [config.userResolver] - UserResolver for telegram ID to username mapping
   * @param {Object} [config.logger] - Logger instance
   */
  constructor(config) {
    super();
    if (!config.dataService) {
      throw new InfrastructureError('YamlMessageQueueRepository requires dataService', {
        code: 'MISSING_DEPENDENCY',
        dependency: 'dataService'
      });
    }
    this.#dataService = config.dataService;
    this.#userResolver = config.userResolver;
    this.#logger = config.logger || console;
  }

  // ===========================================================================
  // Private Helpers
  // ===========================================================================

  /**
   * Extract platform from conversation ID
   * @private
   */
  #extractPlatform(conversationId) {
    const colonIdx = conversationId.indexOf(':');
    return colonIdx > 0 ? conversationId.substring(0, colonIdx) : null;
  }

  /**
   * Extract user ID from conversation ID
   * @private
   */
  #extractUserId(conversationId) {
    if (conversationId.includes('_')) {
      const raw = conversationId.split('_').pop();
      // Strip canonical 'c' prefix from chat IDs (e.g. "c575596036" -> "575596036")
      return raw.replace(/^c/, '');
    }
    return conversationId.replace(/^telegram:/, '');
  }

  /**
   * Get username from conversation ID
   * @private
   */
  #getUsername(conversationId) {
    const userId = this.#extractUserId(conversationId);
    const platform = this.#extractPlatform(conversationId);
    if (platform && this.#userResolver?.resolveUser) {
      return this.#userResolver.resolveUser(platform, userId) || userId;
    }
    return userId;
  }

  /**
   * Get username and relative path for message queue
   * @private
   * @returns {{ username: string, relativePath: string }}
   */
  #getStorageInfo(conversationId) {
    const username = this.#getUsername(conversationId);
    return {
      username,
      relativePath: 'lifelog/journalist/queue'
    };
  }

  /**
   * Load queue data from YAML
   * @private
   */
  #loadData({ username, relativePath }) {
    return readJournalistRecord(this.#dataService.user, relativePath, username, validQueue,
      'message queue', 'QUEUE_READ_FAILED') ?? { queue: [] };
  }

  /**
   * Save queue data to YAML
   * @private
   */
  #saveData({ username, relativePath }, data) {
    if (!this.#dataService.user.write(relativePath, data, username)) {
      throw new InfrastructureError('Message queue write failed', { code: 'QUEUE_WRITE_FAILED' });
    }
  }

  // ===========================================================================
  // IMessageQueueRepository Implementation
  // ===========================================================================

  /**
   * Load unsent queue items for a chat
   * @param {string} chatId - Conversation ID
   * @returns {Promise<Object[]>}
   */
  async loadUnsentQueue(chatId) {
    const data = this.#loadData(this.#getStorageInfo(chatId));

    // Filter to unsent items only
    return data.queue.filter(item => !hasReceipt(item));
  }

  /**
   * Save queue items
   * @param {string} chatId - Conversation ID
   * @param {Object[]} items - Queue items to save
   * @returns {Promise<void>}
   */
  async saveToQueue(chatId, items) {
    const target = this.#getStorageInfo(chatId);
    const data = this.#loadData(target);

    // Add or update items
    for (const input of items) {
      const item = asRow(input);
      const existingIndex = item.uuid ? data.queue.findIndex(q => q.uuid === item.uuid) : -1;
      if (existingIndex >= 0) {
        const current = data.queue[existingIndex];
        const merged = { ...current, ...item };
        if (current.messageId != null) merged.messageId = current.messageId;
        if (current.sentAt) merged.sentAt = current.sentAt;
        data.queue[existingIndex] = merged;
      } else {
        data.queue.push({
          ...item,
          uuid: item.uuid || `queue-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          createdAt: item.createdAt || nowTs24()
        });
      }
    }

    this.#saveData(target, data);

    this.#logger.debug?.('queue.saved', {
      chatId,
      itemCount: items.length
    });
  }

  /**
   * Mark a queue item as sent
   * @param {string} uuid - Queue item UUID
   * @param {string} messageId - Telegram message ID
   * @param {string} chatId - Chat owning the queue
   * @returns {Promise<void>}
   */
  async markSent(uuid, messageId, chatId) {
    if (!chatId) throw new TypeError('A chat ID is required to mark a queue item sent');
    await this.markSentForChat(chatId, uuid, messageId);
  }

  /**
   * Mark a queue item as sent for a specific chat
   * @param {string} chatId - Conversation ID
   * @param {string} uuid - Queue item UUID
   * @param {string} messageId - Telegram message ID
   * @returns {Promise<void>}
   */
  async markSentForChat(chatId, uuid, messageId) {
    const target = this.#getStorageInfo(chatId);
    const data = this.#loadData(target);

    const item = data.queue.find(q => q.uuid === uuid);
    if (item) {
      item.sentAt = nowTs24();
      item.messageId = messageId;
      this.#saveData(target, data);

      this.#logger.debug?.('queue.markSent', { chatId, uuid, messageId });
    }
  }

  /**
   * Clear entire queue for a chat
   * @param {string} chatId - Conversation ID
   * @returns {Promise<void>}
   */
  async clearQueue(chatId) {
    const target = this.#getStorageInfo(chatId);
    const data = this.#loadData(target);
    this.#saveData(target, { ...data, queue: [] });

    this.#logger.debug?.('queue.cleared', { chatId });
  }

  /**
   * Delete unprocessed/unsent items
   * @param {string} chatId - Conversation ID
   * @returns {Promise<void>}
   */
  async deleteUnprocessed(chatId) {
    const target = this.#getStorageInfo(chatId);
    const data = this.#loadData(target);

    // Keep only sent items
    const originalCount = data.queue.length;
    data.queue = data.queue.filter(hasReceipt);

    const deletedCount = originalCount - data.queue.length;

    if (deletedCount > 0) {
      this.#saveData(target, data);
      this.#logger.debug?.('queue.deleteUnprocessed', { chatId, deletedCount });
    }
  }

  /**
   * Get queue item by UUID
   * @param {string} chatId - Conversation ID
   * @param {string} uuid - Queue item UUID
   * @returns {Promise<Object|null>}
   */
  async getByUuid(chatId, uuid) {
    const data = this.#loadData(this.#getStorageInfo(chatId));

    return data.queue.find(q => q.uuid === uuid) || null;
  }

  /**
   * Update a queue item
   * @param {string} chatId - Conversation ID
   * @param {string} uuid - Queue item UUID
   * @param {Object} updates - Updates to apply
   * @returns {Promise<Object|null>}
   */
  async updateItem(chatId, uuid, updates) {
    const target = this.#getStorageInfo(chatId);
    const data = this.#loadData(target);

    const index = data.queue.findIndex(q => q.uuid === uuid);
    if (index >= 0) {
      data.queue[index] = { ...data.queue[index], ...updates };
      this.#saveData(target, data);
      return data.queue[index];
    }

    return null;
  }
}

export default YamlMessageQueueRepository;
