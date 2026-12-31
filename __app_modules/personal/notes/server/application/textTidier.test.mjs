import { expect, it, vi } from 'vitest';
import { createTextTidier } from './textTidier.mjs';

const aiGateway = (answer = '"Lemon rice"') => ({ isConfigured: () => true, miniModel: 'small', chat: vi.fn(async () => answer) });
const decider = kinds => ({ isConfigured: () => true, evaluate: vi.fn(async (state, questions) => ({
  answers: Object.fromEntries(Object.keys(questions).map((id, at) => [id, id.startsWith('line') ? { choice: kinds[at] } : { probability: kinds[at] ?? 0 }])) })) });

it('takes the title from one model and what each line is from the other', async () => {
  const ai = aiGateway(), decisionGateway = decider(['heading', 'item', 'item']);
  await expect(createTextTidier({ aiGateway: ai, decisionGateway })('To buy\n2 cups rice\n1 lemon')).resolves
    .toEqual({ title: 'Lemon rice', body: '## To buy\n\n- 2 cups rice\n- 1 lemon' });
  expect(ai.chat.mock.calls[0][1]).toMatchObject({ model: 'small' });
  expect(decisionGateway.evaluate).toHaveBeenCalledTimes(1);
  expect(decisionGateway.evaluate.mock.calls[0][0]).toEqual({ lines: { line_1: 'To buy', line_2: '2 cups rice', line_3: '1 lemon' } });
});

it('asks nothing about a table, and only names a very long text', async () => {
  const decisionGateway = decider([]), tidy = createTextTidier({ aiGateway: aiGateway(), decisionGateway });
  expect((await tidy('Day\tTime\nMonday\t3:15')).body).toMatch(/^\| Day \| Time \|/);
  await expect(tidy('One line.\n'.repeat(301))).resolves.toEqual({ title: 'Lemon rice', body: null });
  expect(decisionGateway.evaluate).not.toHaveBeenCalled();
});

it('looks only for what was asked', async () => {
  const ai = aiGateway(), decisionGateway = decider(['item', 'item']), tidy = createTextTidier({ aiGateway: ai, decisionGateway });
  await expect(tidy('Eggs\nMilk', { only: 'title' })).resolves.toEqual({ title: 'Lemon rice', body: null });
  expect(decisionGateway.evaluate).not.toHaveBeenCalled();
  await expect(tidy('Eggs\nMilk', { only: 'layout' })).resolves.toEqual({ title: null, body: '- Eggs\n- Milk' });
  expect(ai.chat).toHaveBeenCalledTimes(1);
});

it('gives what it has when either is away, and logs no words', async () => {
  const away = async () => { throw new Error('away'); }, logger = { info: vi.fn(), warn: vi.fn() };
  await expect(createTextTidier({ aiGateway: { isConfigured: () => true, chat: away }, decisionGateway: decider(['item', 'item']), logger })('Eggs\nMilk')).resolves
    .toEqual({ title: null, body: '- Eggs\n- Milk' });
  await expect(createTextTidier({ aiGateway: aiGateway(), decisionGateway: { isConfigured: () => true, evaluate: away }, logger })('Eggs\nMilk')).resolves
    .toEqual({ title: 'Lemon rice', body: null });
  await expect(createTextTidier({})('Eggs\nMilk')).resolves.toEqual({ title: null, body: null });
  expect(JSON.stringify([logger.info.mock.calls, logger.warn.mock.calls])).not.toMatch(/Eggs|Milk|Lemon/);
});
