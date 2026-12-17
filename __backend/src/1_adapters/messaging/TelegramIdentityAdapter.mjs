/**
 * TelegramIdentityAdapter
 * @module adapters/messaging/TelegramIdentityAdapter
 *
 * Telegram-specific identity resolution. Combines UserIdentityService (domain)
 * with TelegramChatRef to produce ResolvedIdentity with valid ConversationId.
 *
 * This is the ONLY place Telegram conversationIds should be constructed.
 */

import { createHash } from 'node:crypto';
import { TelegramChatRef } from '../telegram/TelegramChatRef.mjs';
import { ConversationId } from '#domains/messaging/value-objects/ConversationId.mjs';
import { ResolvedIdentity } from '#domains/messaging/value-objects/ResolvedIdentity.mjs';
import { ValidationError } from '#domains/core/errors/index.mjs';

export class TelegramIdentityAdapter {
  #userIdentityService;
  #botConfigs;
  #logger;

  /**
   * @param {Object} deps
   * @param {import('#domains/messaging/services/UserIdentityService.mjs').UserIdentityService} deps.userIdentityService
   * @param {Object} deps.botConfigs - Map of botName → { botId }
   * @param {Object} [deps.logger]
   */
  constructor({ userIdentityService, botConfigs, logger } = {}) {
    this.#userIdentityService = userIdentityService;
    this.#botConfigs = botConfigs || {};
    this.#logger = logger || console;
  }

  /**
   * Resolve identity for a Telegram bot interaction.
   *
   * @param {string} botName - 'nutribot', 'journalist', 'homebot'
   * @param {Object} input - At least one of: platformUserId, username, conversationId
   * @param {string} [input.platformUserId] - Telegram user ID
   * @param {string} [input.username] - System username
   * @param {string} [input.conversationId] - Existing conversationId string to parse
   * @returns {ResolvedIdentity}
   * @throws {ValidationError}
   */
  resolve(botName, { platformUserId, username, conversationId } = {}) {
    const botConfig = this.#botConfigs[botName];
    if (!botConfig?.botId) {
      throw new ValidationError(`No bot config found for "${botName}"`, {
        code: 'MISSING_BOT_CONFIG',
        botName,
      });
    }
    const { botId } = botConfig;

    // Resolve by platformUserId
    if (platformUserId) {
      const resolvedUsername = this.#userIdentityService.resolveUsername('telegram', platformUserId);
      const chatRef = new TelegramChatRef(botId, platformUserId);
      return new ResolvedIdentity({
        username: resolvedUsername,
        conversationId: chatRef.toConversationId(),
      });
    }

    // Resolve by username
    if (username) {
      const resolvedPlatformId = this.#userIdentityService.resolvePlatformId('telegram', username);
      if (!resolvedPlatformId) {
        throw new ValidationError(`Cannot resolve Telegram ID for username "${username}"`, {
          code: 'PLATFORM_ID_NOT_FOUND',
          username,
          platform: 'telegram',
        });
      }
      const chatRef = new TelegramChatRef(botId, resolvedPlatformId);
      return new ResolvedIdentity({
        username,
        conversationId: chatRef.toConversationId(),
      });
    }

    // Resolve by existing conversationId
    if (conversationId) {
      const parsed = ConversationId.parse(conversationId);
      const chatRef = TelegramChatRef.fromConversationId(parsed);
      const resolvedUsername = this.#userIdentityService.resolveUsername('telegram', chatRef.chatId);
      return new ResolvedIdentity({
        username: resolvedUsername,
        conversationId: parsed,
      });
    }

    throw new ValidationError('No resolvable input provided. Need platformUserId, username, or conversationId.', {
      code: 'NO_IDENTITY_INPUT',
    });
  }
}

export default TelegramIdentityAdapter;

// Only server-issued proofs may reach AccountEnrollments. A JSON request
// containing the same identifiers cannot stand in for a verified update.
export function createTelegramRecipients(readLinks) {
  const proofs = new WeakMap();
  function match({ botId, senderId, conversationId }) {
    if (![botId, senderId, conversationId].every(id => typeof id === 'string' && /^[1-9]\d*$/.test(id))
        || senderId !== conversationId) return null;
    const matches = readLinks().filter(row => row.botId === botId && row.senderId === senderId);
    const [row] = matches;
    if (matches.length !== 1 || row.conversationId !== conversationId || !row.accountId || !row.personId || !row.householdId) return null;
    return row;
  }
  function binding(row) {
    const values = [row.botId, row.senderId, row.conversationId, row.householdId, row.personId, row.accountId];
    return 'telegram-' + createHash('sha256').update(JSON.stringify(values)).digest('hex');
  }
  function resolveConversation(subject) {
    const row = match(subject);
    return row && { homeId: row.householdId, personId: row.personId, accountId: row.accountId };
  }
  return {
    resolveConversation,
    reservedSender(senderId) {
      return readLinks().some(row => String(row.senderId) === senderId);
    },
    enrolled(subject, credential) {
      const row = match(subject);
      return !!row && credential?.enrollmentId === binding(row);
    },
    proofFor(subject) {
      const proof = Object.freeze({});
      proofs.set(proof, { ...subject });
      return proof;
    },
    verifyRecipient(proof, token) {
      const subject = proofs.get(proof);
      const identity = subject && match(subject);
      if (!identity) return null;
      const verified = token && createHash('sha256').update(token).digest('hex') === identity.inviteDigest;
      return { provider: 'telegram', issuer: subject.botId, subject: subject.senderId,
        householdId: identity.householdId, personId: identity.personId, accountId: identity.accountId,
        enrollmentId: binding(identity), ...(verified ? { inviteExpiresAt: identity.expiresAt } : {}) };
    },
  };
}
