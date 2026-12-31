import { expect, it, vi } from 'vitest';
import { HttpPlaybackHubAdapter } from '../../../__app_modules/media/media-library/server/adapters/playback-hub/HttpPlaybackHubAdapter.mjs';

it('calls for each player change the hub tells of, and for nothing after it is stopped', async () => {
  let hub;
  const body = new ReadableStream({ start(controller) { hub = controller; } });
  const say = (text) => hub.enqueue(new TextEncoder().encode(text));
  const fetchImpl = vi.fn(async () => ({ status: 200, body }));
  const adapter = new HttpPlaybackHubAdapter({ baseUrl: 'http://hub', httpClient: {}, fetchImpl, logger: {} });
  const changed = vi.fn();
  const stop = adapter.watchPlayers(changed);
  await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledWith('http://hub/api/events', expect.anything()));
  say('event: hello\ndata: {}\n\n');
  await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1)); // connected: something may have been missed
  say('event: slot\ndata: {"slot": 1}\n\n');
  await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(2));
  stop();
  try { say('event: slot\ndata: {"slot": 1}\n\n'); } catch { /* the stream was cancelled */ }
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(changed).toHaveBeenCalledTimes(2);
});
