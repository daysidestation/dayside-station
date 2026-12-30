import { expect, it, vi } from 'vitest';
import { zoomAvailability, joinZoom } from './zoomApi.js';
import { daysideApiResponse } from '../../../../../frontend/src/lib/api.mjs';

vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ daysideApiResponse: vi.fn() }));
const path = '/api/v1/device/tv/meetings/zoom';
const url = 'https://zoom.us/w/123456789?tk=fake%2Btoken';
const dispatchId = crypto.randomUUID();

it('keeps the invitation in the POST body only and returns a matching receipt', async () => {
  const capability = { available: true, wakeable: true };
  const receipt = { status: 'launched', observedInFront: true, dispatchId };
  daysideApiResponse.mockResolvedValueOnce(Response.json(capability)).mockResolvedValueOnce(Response.json(receipt));
  expect(await zoomAvailability('tv')).toEqual(capability);
  expect(daysideApiResponse).toHaveBeenLastCalledWith(path, expect.objectContaining({ method: 'GET', data: undefined }), expect.any(Function));
  expect(await joinZoom('tv', { url, dispatchId })).toEqual(receipt);
  expect(daysideApiResponse).toHaveBeenLastCalledWith(path, expect.objectContaining({ method: 'POST', data: { url, dispatchId } }), expect.any(Function));
});

it('ignores foreign, malformed and missing receipts without replaying', async () => {
  daysideApiResponse.mockClear()
    .mockResolvedValueOnce(Response.json({ status: 'launched', observedInFront: true, dispatchId: 'other' }))
    .mockResolvedValueOnce(Response.json({ status: 'launched', dispatchId }))
    .mockRejectedValueOnce(new Error(url));
  for (let i = 0; i < 3; i++) expect(await joinZoom('tv', { url, dispatchId })).toEqual({ status: 'unconfirmed' });
  expect(daysideApiResponse).toHaveBeenCalledTimes(3);
});

it('stops waiting after wake and launch time out, without a retry', async () => {
  vi.useFakeTimers();
  try {
    daysideApiResponse.mockClear().mockImplementationOnce((path, { signal }) =>
      new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('timeout')))));
    const pending = joinZoom('tv', { url, dispatchId });
    await vi.advanceTimersByTimeAsync(75000);
    expect(await pending).toEqual({ status: 'unconfirmed' });
    expect(daysideApiResponse).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it('discards server details from a refusal and hides unauthorized targets', async () => {
  daysideApiResponse.mockResolvedValueOnce(Response.json({ available: true }, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ status: 'busy', detail: url }, { status: 409 }));
  expect(await zoomAvailability('tv')).toEqual({ available: false, reason: 'not-permitted' });
  expect(await joinZoom('tv', { url, dispatchId })).toEqual({ status: 'busy' });
});

it.each([[422, undefined], [404, undefined], [401, 'signed-out'], [403, 'not-permitted'], [503, 'failed']])('tells a device without Zoom from a refusal and a failure: %s', async (status, reason) => {
  daysideApiResponse.mockResolvedValueOnce(Response.json({ status: 'x' }, { status }));
  expect(await zoomAvailability('tv')).toEqual({ available: false, ...(reason && { reason }) });
});

it('asks nothing for what is no household device, and says a lost connection is a failure', async () => {
  daysideApiResponse.mockClear();
  expect(await zoomAvailability('browser:one')).toEqual({ available: false });
  expect(daysideApiResponse).not.toHaveBeenCalled();
  daysideApiResponse.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  expect(await zoomAvailability('tv')).toEqual({ available: false, reason: 'failed' });
});
