import { describe, expect, it, vi } from 'vitest';
import google from '@googleapis/gmail';
import { GmailHarvester } from './GmailHarvester.mjs';

vi.mock('@googleapis/gmail', () => ({
  default: { auth: { OAuth2: class { setCredentials() {} } }, gmail: vi.fn() },
}));

const day = '2026-03-05';
const first = { id: 'one', time: '08:00' };
const last = { id: 'two', time: '10:00' };

async function run(history, sent = []) {
  const messages = {
    list: async ({ q }) => ({ data: { messages: q.startsWith('is:sent') ? sent : [] } }),
    get: async ({ id }) => ({ data: { id, internalDate: String(Date.parse(day + 'T09:00:00Z')), labelIds: ['SENT'] } }),
  };
  google.gmail.mockReturnValue({ users: { messages } });
  const lifelogStore = { load: async () => structuredClone(history), save: vi.fn() };
  const currentStore = { save: vi.fn() };
  const service = new GmailHarvester({ lifelogStore, currentStore, logger: {},
    googleClientId: 'fixture', googleClientSecret: 'fixture', googleRefreshToken: 'fixture', googleRedirectUri: 'fixture' });
  const result = await service.harvest('reader');
  expect(result.status).toBe('success');
  expect(currentStore.save).toHaveBeenCalledWith('reader', 'gmail', expect.objectContaining({ messages: [] }));
  return { saved: lifelogStore.save, result };
}

describe('Gmail history persistence', () => {
  it('leaves unchanged history on disk even when a known message is fetched again', async () => {
    const { saved, result } = await run({ [day]: [first, last] }, [first]);
    expect(saved).not.toHaveBeenCalled();
    expect(result.latestDate).toBe(day);
  });

  it('retains old mail and inserts a new message once in time order', async () => {
    const { saved } = await run({ [day]: [first, last] }, [{ id: 'new' }, { id: 'new' }]);
    expect(saved).toHaveBeenCalledExactlyOnceWith('reader', 'gmail', {
      [day]: [first, expect.objectContaining({ id: 'new', time: '09:00', category: 'sent' }), last],
    });
  });

  it('repairs an unsorted past day even with no incoming mail', async () => {
    const { saved } = await run({ [day]: [last, first] });
    expect(saved).toHaveBeenCalledExactlyOnceWith('reader', 'gmail', { [day]: [first, last] });
  });

  it('initializes a missing history even if the mailbox is empty', async () => {
    const { saved } = await run(null);
    expect(saved).toHaveBeenCalledExactlyOnceWith('reader', 'gmail', {});
  });
});
