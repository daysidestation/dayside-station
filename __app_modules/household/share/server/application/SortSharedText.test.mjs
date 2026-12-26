import { expect, it, vi } from 'vitest';
import { SortSharedText } from './SortSharedText.mjs';

const gateway = evaluate => ({ isConfigured: () => true, evaluate });
const answering = choice => gateway(vi.fn(async () => ({ model: 'm', answers: { destination: { type: 'choice', choice, confidence: 0.9 } } })));
const logger = () => ({ info: vi.fn(), warn: vi.fn() });

it('answers the picked destination and never logs the words', async () => {
  const log = logger(), decisionGateway = answering('food');
  expect(await new SortSharedText({ decisionGateway, logger: log }).sort('two eggs')).toBe('food');
  const [state, questions] = decisionGateway.evaluate.mock.calls[0];
  expect(state).toEqual({ text: 'two eggs' });
  expect(Object.keys(questions.destination.options)).toEqual(['note', 'journal', 'food']);
  expect(JSON.stringify(log.info.mock.calls)).not.toContain('eggs');
});

it('sends only the start of a long text', async () => {
  const decisionGateway = answering('note');
  await new SortSharedText({ decisionGateway, logger: logger() }).sort('x'.repeat(9000));
  expect(decisionGateway.evaluate.mock.calls[0][0].text).toHaveLength(2000);
});

it('has no answer without a gateway, when it fails, or when it names something else', async () => {
  const sort = decisionGateway => new SortSharedText({ decisionGateway, logger: logger() }).sort('hello');
  expect(await sort(null)).toBe(null);
  expect(await sort({ isConfigured: () => false })).toBe(null);
  expect(await sort(gateway(async () => { throw new Error('offline'); }))).toBe(null);
  expect(await sort(answering('constructor'))).toBe(null);
});
