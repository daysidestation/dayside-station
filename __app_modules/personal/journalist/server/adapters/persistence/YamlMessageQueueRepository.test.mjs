import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlMessageQueueRepository } from './YamlMessageQueueRepository.mjs';
import { SendQuizQuestion } from '../../application/usecases/SendQuizQuestion.mjs';
import { AdvanceToNextQuizQuestion } from '../../application/usecases/AdvanceToNextQuizQuestion.mjs';
import { HandleQuizAnswer } from '../../application/usecases/HandleQuizAnswer.mjs';

const chatId = 'telegram:b7_c8';
const earlier = { uuid: 'first', queuedMessage: 'One', extra: { revision: 1 } };
const next = { uuid: 'second', queuedMessage: 'Two' };
const original = { revision: 2, queue: [earlier] };
let root, file, repo, dataService, userResolver;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-queue-'));
  dataService = new DataService({ configService: { getDataDir: () => root } });
  file = dataService.user.resolvePath('lifelog/journalist/queue', 'sample');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  userResolver = { resolveUser: vi.fn(() => 'sample') };
  repo = new YamlMessageQueueRepository({ dataService, userResolver, logger: {} });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it('keeps earlier questions and extra fields across saves, updates and targeted removals', async () => {
  fs.writeFileSync(file, yaml.dump(original));
  await repo.saveToQueue(chatId, [next]);
  expect(userResolver.resolveUser).toHaveBeenCalledTimes(1);
  await repo.updateItem(chatId, earlier.uuid, { queuedMessage: 'Edited' });
  await repo.markSentForChat(chatId, earlier.uuid, 'receipt');
  expect(await repo.loadUnsentQueue(chatId)).toMatchObject([next]);
  await repo.deleteUnprocessed(chatId);
  const saved = yaml.load(fs.readFileSync(file, 'utf8'));
  expect(saved).toMatchObject({ revision: 2, queue: [{ ...earlier, queuedMessage: 'Edited', messageId: 'receipt' }] });
  await repo.clearQueue(chatId);
  expect(yaml.load(fs.readFileSync(file, 'utf8'))).toEqual({ revision: 2, queue: [] });
});

const changes = () => [
  () => repo.saveToQueue(chatId, [next]),
  () => repo.markSentForChat(chatId, earlier.uuid, 'receipt'),
  () => repo.updateItem(chatId, earlier.uuid, { queuedMessage: 'Edited' }),
  () => repo.deleteUnprocessed(chatId),
  () => repo.clearQueue(chatId),
];

it('refuses damaged queues on every mutation and leaves the original bytes untouched', async () => {
  const write = vi.spyOn(dataService.user, 'write');
  for (const text of ['private: [', '', 'null', 'false', '[]', '{}', 'queue: null', 'queue: {}', 'queue: [9]', 'queue: [null]']) {
    fs.writeFileSync(file, text);
    await expect(repo.markSent(earlier.uuid, 'receipt', chatId)).rejects.toMatchObject({ code: 'QUEUE_READ_FAILED' });
    for (const mutate of changes()) {
      await expect(mutate(), text).rejects.toMatchObject({ code: 'QUEUE_READ_FAILED' });
      expect(fs.readFileSync(file, 'utf8')).toBe(text);
    }
  }
  expect(write).not.toHaveBeenCalled();
});

it('refuses unreadable queues and dangling links even on a clear', async () => {
  const write = vi.spyOn(dataService.user, 'write');
  const denied = vi.spyOn(dataService.user, 'readStrictEntry').mockImplementation(() => {
    throw Object.assign(new Error('private fixture text'), { code: 'EACCES' });
  });
  await expect(repo.loadUnsentQueue(chatId)).rejects.toMatchObject({ code: 'QUEUE_READ_FAILED' });
  for (const mutate of changes()) await expect(mutate()).rejects.toMatchObject({ code: 'QUEUE_READ_FAILED' });
  denied.mockRestore();
  fs.symlinkSync('missing.yml', file);
  await expect(repo.clearQueue(chatId)).rejects.toMatchObject({ code: 'QUEUE_READ_FAILED' });
  expect(fs.readlinkSync(file)).toBe('missing.yml');
  expect(write).not.toHaveBeenCalled();
});

it('reports every failed write and keeps the earlier question unsent', async () => {
  fs.writeFileSync(file, yaml.dump(original));
  vi.spyOn(dataService.user, 'write').mockReturnValue(false);
  for (const mutate of changes()) await expect(mutate()).rejects.toMatchObject({ code: 'QUEUE_WRITE_FAILED' });
  expect(await repo.loadUnsentQueue(chatId)).toEqual([earlier]);
});

it('retains an earlier delivery receipt if a stale queue snapshot is submitted', async () => {
  const sent = { ...earlier, messageId: 'receipt' };
  fs.writeFileSync(file, yaml.dump({ queue: [sent] }));
  await repo.saveToQueue(chatId, [{ ...earlier, messageId: null }]);
  expect(await repo.loadUnsentQueue(chatId)).toEqual([]);
  expect(await repo.getByUuid(chatId, earlier.uuid)).toEqual(sent);
});

it('round-trips a queued quiz entity and persists delivery in the right chat', async () => {
  const messagingGateway = { sendMessage: vi.fn(async () => ({ messageId: 'receipt' })), updateMessage: vi.fn() };
  const questions = ['first', 'second'].map(uuid => ({
    uuid, question: 'Question ' + uuid, choices: ['yes'], markAsked: () => ({ uuid }),
  }));
  const deps = { messagingGateway, messageQueueRepository: repo, logger: {} };
  const send = new SendQuizQuestion({ ...deps, quizRepository: { loadQuestions: async () => questions } });
  await send.execute({ chatId });
  const [row] = await repo.loadUnsentQueue(chatId);
  expect(row).toMatchObject({ chatId, queuedMessage: 'Question second', foreignKey: { quiz: 'second' } });
  const advance = new AdvanceToNextQuizQuestion(deps);
  await advance.execute({ chatId, messageId: 'receipt' });
  expect(await repo.loadUnsentQueue(chatId)).toEqual([]);
  expect(await repo.getByUuid(chatId, row.uuid)).toMatchObject({ messageId: 'receipt' });
  expect(messagingGateway.sendMessage).toHaveBeenCalledTimes(1);
  expect(messagingGateway.updateMessage).toHaveBeenCalledTimes(1);
});

it('records the queue receipt when an answer includes the question UUID', async () => {
  await repo.saveToQueue(chatId, [earlier]);
  const handle = new HandleQuizAnswer({ messageQueueRepository: repo, logger: {},
    recordQuizAnswer: { execute: async () => ({ answerUuid: 'answer' }) },
    advanceToNextQuizQuestion: { execute: async () => ({ action: 'done' }) } });
  await handle.execute({ chatId, messageId: 'receipt', queueUuid: earlier.uuid, questionUuid: 'quiz', answer: 'yes' });
  expect(await repo.loadUnsentQueue(chatId)).toEqual([]);
  expect(await repo.getByUuid(chatId, earlier.uuid)).toMatchObject({ messageId: 'receipt' });
});
