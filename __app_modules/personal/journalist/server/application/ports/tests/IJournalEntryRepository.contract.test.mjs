import { expect, it } from 'vitest';
import { brokenRules, describePortContract } from '../../../../../../../tests/_lib/portContract.mjs';
import { YamlJournalEntryRepository } from '../../../adapters/persistence/YamlJournalEntryRepository.mjs';
import { createJournalQuickInputs } from '../../services/journalQuickInputs.mjs';
import { ProcessTextEntry } from '../../usecases/ProcessTextEntry.mjs';
import { journalEntryRepositoryContract } from './IJournalEntryRepository.contract.mjs';
import { InMemoryJournalEntryRepository } from './InMemoryJournalEntryRepository.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };

function files({ refuse = false } = {}) {
  const documents = new Map();
  const user = {
    read: (path, username) => structuredClone(documents.get(`${username}/${path}`) ?? null),
    readStrictEntry(path, username) {
      return { found: documents.has(`${username}/${path}`), value: structuredClone(this.read(path, username)) };
    },
    write: (path, value, username) => { if (refuse) return false; documents.set(`${username}/${path}`, structuredClone(value)); return true; },
  };
  return new YamlJournalEntryRepository({ dataService: { user }, userResolver: { resolveUser: (_platform, id) => `user-${id}` }, logger });
}

describePortContract('IJournalEntryRepository', journalEntryRepositoryContract, {
  files,
  'in memory': (options) => new InMemoryJournalEntryRepository(options),
});

it('a repository that loses the conversation argument breaks the contract', async () => {
  class Unscoped extends InMemoryJournalEntryRepository {
    findById(id) { return super.findById(id, 'telegram:b1_c10'); }
  }
  expect(await brokenRules(journalEntryRepositoryContract, (options) => new Unscoped(options)))
    .toEqual(['a saved message is found by its ID, in its own conversation only']);
});

it('an entry is never called saved without a journal that can keep it (AUD07)', async () => {
  const entry = { chatId: 'telegram:b1_c10', text: 'Walked', messageId: 'note:1', senderId: 'sam', senderName: 'Sam' };
  for (const journalEntryRepository of [undefined, { findById: async () => null }]) {
    const processTextEntry = new ProcessTextEntry({ messagingGateway: {}, aiGateway: {}, journalEntryRepository, logger });
    await expect(processTextEntry.saveUserMessage(entry)).rejects.toThrow('A journal is required');
    const { submitVoiceMemo } = createJournalQuickInputs({
      processVoiceEntry: {}, processTextEntry, journalEntryRepository, ledgerStore: {}, resolveConversationId: () => null,
    });
    expect(submitVoiceMemo).toBeNull();
  }
});
