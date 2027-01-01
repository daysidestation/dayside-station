// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, readlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlJournalEntryRepository } from './YamlJournalEntryRepository.mjs';

const chat = 'telegram:b7_c8';
const entry = { id:'second', role:'user', content:'new', timestamp:'2026-03-01T12:00:00.000Z' };
let root, file, dataService, repo;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'journal-record-'));
  dataService = new DataService({configService:{getDataDir:()=>root}});
  file = dataService.user.resolvePath('lifelog/journalist/messages','sample');
  mkdirSync(path.dirname(file),{recursive:true});
  repo = new YamlJournalEntryRepository({dataService,userResolver:{resolveUser:()=> 'sample'},logger:{}});
});
afterEach(() => rmSync(root,{recursive:true,force:true}));

it('preserves earlier messages and extra journal fields through append edit and delete', async () => {
  const original = { id:'first', content:'old', senderId:'8', extra:{seen:true}, timestamp:'2026-01-01T00:00:00.000Z' };
  const prior = { version:2, extension:['opaque'], messages:[original] };
  writeFileSync(file, JSON.stringify(prior));
  await repo.save(entry,chat);
  expect(await repo.findAll(chat)).toMatchObject([original,entry]);
  await repo.update({id:'second',content:'edited'},chat);
  expect((await repo.findById('second',chat)).content).toBe('edited');
  await repo.delete('second',chat);
  expect(dataService.user.read('lifelog/journalist/messages','sample')).toEqual(prior);
});

it('refuses damaged journals before every mutation and preserves the original bytes', async () => {
  const write = vi.spyOn(dataService.user,'write');
  for (const text of ['private: [', '', 'null', 'false', '2026-01-01', '[]', 'other: 1',
    'messages: null', 'messages: {broken: true}', 'messages: [42]', 'messages: [null]']) {
    writeFileSync(file,text);
    for (const operation of [
      () => repo.save(entry,chat),
      () => repo.update(entry,chat),
      () => repo.delete('second',chat),
    ]) {
      await expect(operation(),text).rejects.toMatchObject({code:'JOURNAL_READ_FAILED'});
      expect(readFileSync(file,'utf8')).toBe(text);
    }
  }
  expect(write).not.toHaveBeenCalled();
});

it('starts from a genuinely absent file and loads it for display', async () => {
  expect(await repo.findAll(chat)).toEqual([]);
  await repo.save(entry,chat);
  expect(await repo.getMessageHistory(chat)).toMatchObject([{...entry,text:'new'}]);
});

it('keeps owner fields when a later delivery edits an existing message', async () => {
  const source = {platform:'telegram',conversationId:chat,messageId:entry.id,senderId:'8',importTag:'keep'};
  const previous = {...entry, senderId:'8', senderName:'Author', extension:{note:'keep'}, source};
  writeFileSync(file, JSON.stringify({messages:[previous]}));
  await repo.save({...entry,content:'correction',edit:{edited:true}},chat);
  expect(await repo.findAll(chat)).toMatchObject([{
    content:'correction', senderName:'Author', extension:previous.extension, source:{importTag:'keep',edited:true},
  }]);
});

it('will not use the tolerant display read when strict evidence is missing', async () => {
  delete dataService.user.readStrictEntry;
  const write = vi.spyOn(dataService.user,'write');
  await expect(repo.save(entry,chat)).rejects.toMatchObject({code:'JOURNAL_READ_FAILED'});
  expect(write).not.toHaveBeenCalled();
});

it('keeps display reads tolerant while a strict read failure prevents writes', async () => {
  writeFileSync(file,'private: [');
  expect(await repo.findAll(chat)).toEqual([]);
  const write = vi.spyOn(dataService.user,'write');
  vi.spyOn(dataService.user,'readStrictEntry').mockImplementation(() => {
    throw Object.assign(new Error('private bytes'), {code:'EACCES'});
  });
  await expect(repo.save(entry,chat)).rejects.toMatchObject({code:'JOURNAL_READ_FAILED'});
  expect(write).not.toHaveBeenCalled();
  expect(readFileSync(file,'utf8')).toBe('private: [');
});

it('refuses to replace a broken journal link', async () => {
  symlinkSync('missing.yml',file);
  await expect(repo.save(entry,chat)).rejects.toMatchObject({code:'JOURNAL_READ_FAILED'});
  expect(readlinkSync(file)).toBe('missing.yml');
});

it('writes only the journal whose original document passed the strict read', async () => {
  const resolveUser = vi.fn().mockReturnValueOnce('sample').mockReturnValue('other');
  const journal = new YamlJournalEntryRepository({dataService,userResolver:{resolveUser},logger:{}});
  await journal.save(entry,chat);
  expect(resolveUser).toHaveBeenCalledTimes(1);
  expect(dataService.user.read('lifelog/journalist/messages','sample').messages).toHaveLength(1);
  expect(dataService.user.read('lifelog/journalist/messages','other')).toBeNull();
});
