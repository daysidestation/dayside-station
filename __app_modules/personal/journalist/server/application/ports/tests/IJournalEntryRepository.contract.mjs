/**
 * What every journal repository must do. `make({ refuse })` builds an empty one;
 * with `refuse` the store behind it cannot be written.
 */
import assert from 'node:assert/strict';
import { IJournalEntryRepository } from '../IJournalEntryRepository.mjs';

const MINE = 'telegram:b1_c10';
const OTHER = 'telegram:b1_c20';
const day = (date) => ({ at: new Date(`${date}T12:00:00.000Z`) });
const said = (messageId, text, extra = {}) => ({ messageId, chatId: MINE, role: 'user', senderId: 'sam', senderName: 'Sam', text, ...extra });
const ids = (rows) => rows.map((row) => row.id);

export const journalEntryRepositoryContract = {
  'offers every operation itself': async (make) => {
    const repository = make({});
    const optional = ['constructor', 'getUsername', 'getMessageById'];
    for (const name of Object.getOwnPropertyNames(IJournalEntryRepository.prototype).filter((n) => !optional.includes(n))) {
      assert.notEqual(repository[name], IJournalEntryRepository.prototype[name], `${name} is not implemented`);
      assert.equal(typeof repository[name], 'function', name);
    }
  },

  'a saved message is found by its ID, in its own conversation only': async (make) => {
    const repository = make({});
    const stored = await repository.saveMessage(said('note:1', 'Walked'), day('2026-08-28'));
    assert.deepEqual([stored.id, stored.content], ['note:1', 'Walked']);
    assert.equal((await repository.findById('note:1', MINE)).content, 'Walked');
    assert.equal(await repository.findById('note:1', OTHER), null);
    assert.equal(await repository.findById('note:2', MINE), null);
  },

  'a message that could not be kept rejects': async (make) => {
    await assert.rejects(make({ refuse: true }).saveMessage(said('1', 'Lost')));
  },

  'messages read oldest first, whatever order they were saved in': async (make) => {
    const repository = make({});
    await repository.saveMessage(said('b', 'Second'), day('2026-08-28'));
    await repository.saveMessage(said('a', 'First'), day('2026-08-20'));
    assert.deepEqual(ids(await repository.findAll(MINE)), ['a', 'b']);
    assert.deepEqual((await repository.getMessageHistory(MINE, 1)).map((row) => row.text), ['Second']);
    assert.deepEqual(ids(await repository.findByDateRange(MINE, '2026-08-20', '2026-08-27')), ['a']);
  },

  'recent messages leave out old ones': async (make) => {
    const repository = make({});
    await repository.saveMessage(said('old', 'Old'), day('2020-01-01'));
    await repository.saveMessage(said('new', 'New'));
    assert.deepEqual(ids(await repository.findRecent(MINE, 7)), ['new']);
  },

  'the bot\'s own messages can be asked for, and a message deleted': async (make) => {
    const repository = make({});
    await repository.saveMessage(said('1', 'Hi'), day('2026-08-20'));
    await repository.saveMessage(said('2', 'How was it?', { role: 'assistant', senderId: 'bot' }), day('2026-08-21'));
    assert.deepEqual((await repository.getRecentBotMessages(MINE, 5)).map((row) => [row.messageId, row.text]), [['2', 'How was it?']]);
    await repository.delete('2', MINE);
    assert.deepEqual(ids(await repository.findAll(MINE)), ['1']);
  },
};
