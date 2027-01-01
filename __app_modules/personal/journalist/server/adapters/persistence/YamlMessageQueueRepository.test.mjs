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
import { RecordQuizAnswer } from '../../application/usecases/RecordQuizAnswer.mjs';
import { InitiateJournalPrompt } from '../../application/usecases/InitiateJournalPrompt.mjs';
import { InitiateDebriefInterview } from '../../application/usecases/InitiateDebriefInterview.mjs';
import { HandleSpecialStart } from '../../application/usecases/HandleSpecialStart.mjs';
import { GenerateTherapistAnalysis } from '../../application/usecases/GenerateTherapistAnalysis.mjs';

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
    uuid, question: 'Question ' + uuid, choices: ['yes', 'no'], markAsked: () => ({ uuid }),
  }));
  const deps = { messagingGateway, messageQueueRepository: repo, logger: {} };
  const send = new SendQuizQuestion({ ...deps, quizRepository: { loadQuestions: async () => questions } });
  await send.execute({ chatId });
  const [row] = await repo.loadUnsentQueue(chatId);
  expect(row).toMatchObject({ chatId, queuedMessage: 'Question second', choices: [['yes'], ['no']], foreignKey: { quiz: 'second' } });
  const advance = new AdvanceToNextQuizQuestion(deps);
  await advance.execute({ chatId, messageId: 'receipt' });
  expect(await repo.loadUnsentQueue(chatId)).toEqual([]);
  expect(await repo.getByUuid(chatId, row.uuid)).toMatchObject({ messageId: 'receipt' });
  expect(messagingGateway.sendMessage).toHaveBeenCalledTimes(1);
  expect(messagingGateway.updateMessage).toHaveBeenCalledTimes(1);
  expect(messagingGateway.updateMessage).toHaveBeenCalledWith(chatId, 'receipt', expect.objectContaining({
    text: '📋 Question second', choices: [['yes'], ['no']], foreignKey: expect.objectContaining({ quiz: 'second' }),
  }));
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

function flows() {
  const messagingGateway = {
    sendMessage: vi.fn(async () => ({ messageId: 'reply' })),
    updateMessage: vi.fn(), deleteMessage: vi.fn(),
  };
  const logger = { warn: vi.fn() };
  const quizRepository = { recordAnswer: vi.fn() };
  const deps = {
    messagingGateway, messageQueueRepository: repo, logger, quizRepository,
    aiGateway: { chat: async () => 'Sample question?' },
    journalEntryRepository: {
      getMessageHistory: async () => [{ senderName: 'Test', timestamp: 1, text: 'Example. '.repeat(20) }],
      saveMessage: vi.fn(),
    },
    debriefRepository: { getRecentDebriefs: async () => [{ date: '2026-01-02', summary: 'Example' }] },
  };
  const initiateJournalPrompt = new InitiateJournalPrompt(deps);
  const advanceToNextQuizQuestion = new AdvanceToNextQuizQuestion({ ...deps, initiateJournalPrompt });
  const recordQuizAnswer = new RecordQuizAnswer(deps);
  return { ...deps, initiateJournalPrompt, advanceToNextQuizQuestion, recordQuizAnswer };
}

const answer = { chatId, messageId: 'receipt', questionUuid: 'quiz', answer: 'yes' };
const playable = { ...next, chatId, foreignKey: { quiz: 'other' }, choices: [['first'], ['second']] };

it('continues prompts, debrief, special start and analysis without resetting an unreadable queue', async () => {
  const deps = flows();
  for (const bytes of ['', 'queue: null', 'private: [', 'queue: [{uuid: first}, false]']) {
    fs.writeFileSync(file, bytes);
    await expect(deps.initiateJournalPrompt.execute({ chatId })).resolves.toMatchObject({ success: true });
    await expect(new InitiateDebriefInterview(deps).execute({ conversationId: chatId })).resolves.toMatchObject({ success: true });
    await expect(new HandleSpecialStart(deps).execute({ ...answer, text: 'change' })).resolves.toMatchObject({ action: 'roll' });
    await expect(new GenerateTherapistAnalysis(deps).execute({ chatId })).resolves.toMatchObject({ success: true });
    expect(fs.readFileSync(file, 'utf8')).toBe(bytes);
  }
  expect(deps.logger.warn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ code: 'QUEUE_READ_FAILED' }));
  expect(JSON.stringify(deps.logger.warn.mock.calls)).not.toContain('private');
});

it.each([undefined, 'first'])('records the answer and transitions once despite a damaged queue with receipt %j', async queueUuid => {
  const deps = flows();
  const bytes = 'private: [';
  fs.writeFileSync(file, bytes);
  const result = await new HandleQuizAnswer(deps).execute({ ...answer, queueUuid });
  expect(result).toMatchObject({ success: true, nextAction: 'transition_to_journal' });
  expect(deps.quizRepository.recordAnswer).toHaveBeenCalledTimes(1);
  expect(deps.quizRepository.recordAnswer).toHaveBeenCalledWith('quiz', expect.objectContaining({ answer: 'yes' }));
  expect(deps.messagingGateway.updateMessage).not.toHaveBeenCalled();
  expect(deps.messagingGateway.sendMessage).toHaveBeenCalledTimes(1);
  expect(fs.readFileSync(file, 'utf8')).toBe(bytes);
});

it('leaves the receipt alone when recording the answer fails', async () => {
  const deps = flows();
  const bytes = yaml.dump(original);
  fs.writeFileSync(file, bytes);
  deps.quizRepository.recordAnswer.mockRejectedValueOnce(new Error('Answer unavailable'));
  await expect(new HandleQuizAnswer(deps).execute({ ...answer, queueUuid: earlier.uuid })).rejects.toThrow('Answer unavailable');
  expect(deps.messagingGateway.sendMessage).not.toHaveBeenCalled();
  expect(fs.readFileSync(file, 'utf8')).toBe(bytes);
});

it('transitions to the journal for a legacy question with no usable choices or the wrong chat', async () => {
  const deps = flows();
  await repo.saveToQueue(chatId, [
    { ...playable, choices: null },
    { ...playable, uuid: 'a', choices: [['yes'], [' ']] },
    { ...playable, uuid: 'b', choices: [['same'], ['same']] },
    { ...playable, uuid: 'c', chatId: 'another' },
  ]);
  const result = await deps.advanceToNextQuizQuestion.execute(answer);
  expect(result.action).toBe('transition_to_journal');
  expect(deps.messagingGateway.updateMessage).not.toHaveBeenCalled();
  expect(deps.messagingGateway.sendMessage).toHaveBeenCalledTimes(1);
});

it('uses the journal transition if the answer repository is unavailable', async () => {
  const deps = flows();
  await repo.saveToQueue(chatId, [playable]);
  const skipped = new RecordQuizAnswer({ logger: {} });
  const result = await new HandleQuizAnswer({ ...deps, recordQuizAnswer: skipped }).execute(answer);
  expect(result.nextAction).toBe('transition_to_journal');
  expect(deps.messagingGateway.updateMessage).not.toHaveBeenCalled();
});

it('returns through the bound journal context when inline edits are unavailable', async () => {
  const deps = flows();
  await repo.saveToQueue(chatId, [playable]);
  const responseContext = { deleteMessage: vi.fn(), sendMessage: vi.fn(async () => ({ messageId: 'reply' })) };
  const result = await new HandleQuizAnswer(deps).execute({ ...answer, responseContext });
  expect(result.nextAction).toBe('transition_to_journal');
  expect(responseContext.sendMessage).toHaveBeenCalledTimes(1);
  expect(deps.messagingGateway.updateMessage).not.toHaveBeenCalled();
});

it('propagates errors outside the two known queue storage failures', async () => {
  const deps = flows();
  vi.spyOn(repo, 'clearQueue').mockRejectedValueOnce(new Error('Unexpected application error'));
  await expect(deps.initiateJournalPrompt.execute({ chatId })).rejects.toThrow('Unexpected application error');
  expect(deps.messagingGateway.sendMessage).not.toHaveBeenCalled();
});

it.each([undefined, 'second'])('falls through to the journal after a failed delivery receipt %j', async queueUuid => {
  const deps = flows();
  await repo.saveToQueue(chatId, [playable]);
  const bytes = fs.readFileSync(file);
  vi.spyOn(dataService.user, 'write').mockReturnValue(false);
  const result = await new HandleQuizAnswer(deps).execute({ ...answer, queueUuid });
  expect(result.nextAction).toBe('transition_to_journal');
  expect(deps.quizRepository.recordAnswer).toHaveBeenCalledTimes(1);
  expect(deps.messagingGateway.updateMessage).toHaveBeenCalledTimes(queueUuid ? 0 : 1);
  expect(deps.messagingGateway.deleteMessage).toHaveBeenCalledWith(chatId, 'receipt');
  expect(deps.messagingGateway.sendMessage).toHaveBeenCalledTimes(1);
  expect(deps.logger.warn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ code: 'QUEUE_WRITE_FAILED' }));
  expect(fs.readFileSync(file)).toEqual(bytes);
});
