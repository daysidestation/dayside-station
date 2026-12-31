import { describe, expect, it, vi } from 'vitest';
import { createPictureTitler } from './pictureTitler.mjs';

const picture = { type: 'image/png', data: Buffer.from('png') };
const gateway = (answer, more) => ({ isConfigured: () => true, miniModel: 'small', chatWithImage: vi.fn(async () => { if (answer instanceof Error) throw answer; return answer; }), ...more });

describe('a headline for a picture', () => {
  it('asks the small model, with the picture and no more room than a headline needs', async () => {
    const aiGateway = gateway('Miller Open House 8 Jan 4:30pm');
    expect(await createPictureTitler({ aiGateway })(picture)).toBe('Miller Open House 8 Jan 4:30pm');
    const [messages, image, options] = aiGateway.chatWithImage.mock.calls[0];
    expect(messages.at(-1).role).toBe('user');
    expect(image).toBe('data:image/png;base64,' + Buffer.from('png').toString('base64'));
    expect(options).toMatchObject({ model: 'small', maxTokens: 60 });
  });

  it.each([['"Lunch menu."', 'Lunch menu'], ['\n# **Lunch  menu**\nIt lists soups.', 'Lunch menu'], ['NONE', null], ['None.', null], ['', null], [undefined, null], ['x'.repeat(300), 'x'.repeat(100)]])('takes one plain line from %j', async (answer, title) => {
    expect(await createPictureTitler({ aiGateway: gateway(answer) })(picture)).toBe(title);
  });

  it('has none without a service, or when the service fails, and logs no words', async () => {
    const logger = { info: vi.fn(), warn: vi.fn() };
    expect(await createPictureTitler({ aiGateway: null })(picture)).toBeNull();
    expect(await createPictureTitler({ aiGateway: gateway('x', { isConfigured: () => false }) })(picture)).toBeNull();
    expect(await createPictureTitler({ aiGateway: gateway(new Error('busy')), logger })(picture)).toBeNull();
    expect(logger.warn).toHaveBeenCalledOnce();
    await createPictureTitler({ aiGateway: gateway('Private party'), logger })(picture);
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain('Private');
  });
});
