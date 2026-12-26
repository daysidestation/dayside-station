import { beforeEach, expect, it, vi } from 'vitest';
import { setToken } from '@/lib/auth.js';
import note from '../../../__app_modules/personal/notes/browser/capture.js';
import journal from '../../../__app_modules/personal/journalist/browser/capture.js';
import food from '../../../__app_modules/wellness/nutribot/browser/capture.js';

// What each destination of the share page sends, and what it says when refused.
const answer = (status, body) => new Response(JSON.stringify(body), { status });
const sent = () => fetch.mock.calls.map(([url, { method, body }]) => [method, new URL(url, location.origin).pathname, body]);
beforeEach(() => {
  setToken('synthetic-token');
  global.fetch = vi.fn(async () => answer(200, { ok: true }));
});

it('saves a note in the Inbox under its first line', async () => {
  fetch.mockImplementation(async url => String(url).endsWith('/notebooks') ? answer(200, { notebook: { id: 'n1' } }) : answer(201, {}));
  expect(await note.save('\nFix the tap\nupstairs')).toBe(null);
  expect(JSON.parse(sent()[1][2])).toEqual({ title: 'Fix the tap', body: '\nFix the tap\nupstairs', notebookId: 'n1' });
});

it('saves a note where nothing is filed in notebooks, and passes on a refusal', async () => {
  fetch.mockImplementation(async url => String(url).endsWith('/notebooks') ? answer(409, { error: 'x' }) : answer(201, {}));
  expect(await note.save('Hi')).toBe(null);
  expect(JSON.parse(sent()[1][2]).notebookId).toBe(null);
  fetch.mockImplementation(async () => answer(403, { error: 'These notes belong to another user' }));
  expect(await note.save('Hi')).toBe('These notes belong to another user');
  fetch.mockImplementation(async () => answer(401, {}));
  await expect(note.save('Hi')).rejects.toMatchObject({ status: 401 });
});

it('writes a journal entry with its id, and explains a refusal', async () => {
  expect(await journal.save('Great dinner', 'id-1')).toBe(null);
  const [url, { method, headers, body }] = fetch.mock.calls[0];
  expect(new URL(url, location.origin).pathname).toBe('/api/v1/journalist/text');
  expect({ method, body, type: headers['Content-Type'], id: headers['X-Dayside-Input-Id'], auth: headers.Authorization }).toEqual({
    method: 'POST', body: 'Great dinner', type: 'text/plain; charset=utf-8', id: 'id-1', auth: 'Bearer synthetic-token' });
  fetch.mockImplementation(async () => answer(403, { error: 'device_not_allowed' }));
  expect(await journal.save('Hi', 'id-2')).toContain('does not accept journal entries');
});

it('logs food, and says so when none was found', async () => {
  const answers = [{ noFood: true }, { committed: true }];
  fetch.mockImplementation(async (url, init) => answer(200, init.method === 'POST' ? answers.shift() : { sessions: [] }));
  expect(await food.save('hello', 'id-1')).toContain('No food');
  expect(await food.save('two eggs', 'id-2')).toBe(null);
  expect(JSON.parse(sent().at(-1)[2])).toMatchObject({ type: 'text', content: 'two eggs', operationId: 'id-2' });
});

it('never sends food when the sign-in has ended, since the server would pick a default person', async () => {
  fetch.mockImplementation(async () => answer(401, {}));
  await expect(food.save('two eggs', 'id-1')).rejects.toMatchObject({ status: 401 });
  expect(sent().map(([method]) => method)).toEqual(['GET']);
});
