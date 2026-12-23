// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createJournalistApiRouter } from './journalistApi.mjs';

const wire = gateway => {
  const container = Object.fromEntries(['getProcessVoiceEntry', 'getProcessTextEntry', 'getInitiateJournalPrompt',
    'getGenerateMorningDebrief', 'getSendMorningDebrief'].map(name => [name, vi.fn(() => {
    if (!gateway) throw new Error('messagingGateway not configured');
    return { execute: vi.fn(), transcribe: vi.fn() };
  })]));
  const router = createJournalistApiRouter({ journalistServices: { journalistContainer: container }, configService: {},
    telegramIdentityAdapter: { resolve: vi.fn() }, botId: '', gateway, aiGatewayAvailable: true, logger: {} });
  return { container, router };
};

it('starts for a household that has an AI key and no chat bot', () => {
  const { container, router } = wire(null);
  expect(typeof router).toBe('function');
  for (const build of Object.values(container)) expect(build).not.toHaveBeenCalled();
});

it('builds the AI operations once the bot is there', () => {
  expect(wire({ sendMessage: vi.fn() }).container.getProcessVoiceEntry).toHaveBeenCalledOnce();
});
