import { expect, it, vi } from 'vitest';
import { dispatchResponse } from './responseHandlers.mjs';

it.each([['nfc', 'scan'], ['barcode', 'scan'], ['voice', 'person'], ['phone', 'person'], ['state', 'home-automation'], [undefined, 'home-automation']])(
  'a load from a %s trigger is from %s', async (modality, kind) => {
    const execute = vi.fn(async () => ({ ok: true }));
    await dispatchResponse({ kind: 'content', target: 'den', expression: { action: 'play', contentId: 'plex:1' }, dispatchId: 'd' },
      { modality, wakeAndLoadService: { execute }, createDispatchId: () => 'd', logger: { info() {}, warn() {}, debug() {} } });
    expect(execute.mock.calls[0][2].sendKind).toBe(kind);
  });
