import { Readable } from 'node:stream';
import { expect, it, vi } from 'vitest';
import life from './life.mjs';

async function run(command, { write = false, input, answer = {}, status = 200, env = {}, failure } = {}) {
  let stdout = '', stderr = '';
  const audit = vi.fn();
  const fetch = vi.fn(async url => {
    if (url.pathname === '/api/v1/auth/me') return Response.json({ personId: 'writer', householdId: 'home' });
    if (failure) throw new Error(failure);
    return typeof answer === 'string' ? new Response(answer, { status }) : Response.json(answer, { status });
  });
  const result = await life.run({ positional: command.split(' '), flags: {} }, {
    stdout: { write: chunk => { stdout += chunk; } }, stderr: { write: chunk => { stderr += chunk; } },
    stdin: Readable.from(input === undefined ? [] : [JSON.stringify(input)]),
    fetch, allowWrite: write, getWriteAuditor: async () => ({ log: audit }),
    env: { DSCLI_USER_ID: 'writer', DSCLI_SESSION_TOKEN: 'synthetic', ...env },
  });
  expect(result.exitCode === 0).toBe(!stderr);
  expect(Boolean(stdout)).toBe(!stderr);
  return { body: JSON.parse(stdout || stderr), fetch, audit, ...result };
}

it('offers one question at a time with a minimal context and the corresponding save operation', async () => {
  const answer = { purpose: { statement: 'A purpose' }, feedback: [{ content: 'private' }] };
  const next = await run('context interview', { answer });
  expect(next.body).toMatchObject({ topic: 'values', current: [], save: { command: 'dscli life plan value --allow-write' } });
  expect(next.body.question).toMatch(/\?$/);
  expect(JSON.stringify(next.body)).not.toMatch(/private|A purpose/);
  const revisit = await run('context interview purpose', { answer });
  expect(revisit.body).toMatchObject({ topic: 'purpose', current: 'A purpose', save: { effect: 'set' } });
  expect(next.audit).not.toHaveBeenCalled();
  expect((await run('context sources')).body.manual.kind).toBe('check-in');
});

it.each(['plan create', 'plan patch qualities', 'plan refresh', 'record', 'reflect create', 'reflect write-story', 'plan write-book'])(
  'requires a fresh write flag before input or access for %s', async command => {
    const result = await run(command);
    expect(result.body.error).toBe('allow_write_required');
    expect(result.fetch).not.toHaveBeenCalled();
    expect(result.audit).not.toHaveBeenCalled();
  });

it.each([
  ['log day 2025-02-29'], ['log range 2025-02-02 2025-01-01'], ['context goal ../now'],
  ['context interview constructor'], ['plan patch __proto__', {}], ['plan patch qualities', { bad: 'shape' }],
  ['plan goal', { userId: 'other' }], ['reviews load', { id: 'id', revision: 3 }], ['photos search', { source: 'other' }],
  ['reflect load', { id: 'id' }], ['journal extra'], ['record', { text: 'entry', inputId: 'bad\nkey' }],
])('rejects invalid selectors and overrides before any data request for %s', async (command, input) => {
  const result = await run(command, { write: true, input });
  expect(result.exitCode).toBe(2);
  expect(result.fetch).not.toHaveBeenCalled();
});

it('reads Journalist Markdown as text and sends journal entries with stable retry headers', async () => {
  const journal = await run('journal', { answer: '# Record' });
  expect(journal.body).toEqual({ markdown: '# Record' });
  const input = { text: 'The interview answer', inputId: 'stable', recordedAt: 1700000000000 };
  const { fetch, audit, body } = await run('record', { write: true, input });
  expect(fetch.mock.calls[1][0].pathname).toBe('/api/v1/journalist/text');
  expect(fetch.mock.calls[1][1]).toMatchObject({
    method: 'POST', body: input.text, redirect: 'error',
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Dayside-Input-Id': 'stable', 'X-Dayside-Recorded-At': String(input.recordedAt) },
  });
  expect(body.inputId).toBe('stable');
  expect(JSON.stringify(audit.mock.calls)).not.toContain(input.text);
  const retry = await run('record', { write: true, input, failure: input.text });
  expect(retry.body).toEqual({ error: 'backend_unavailable', inputId: 'stable', recordedAt: input.recordedAt });
});

it('keeps the photo query scoped to Immich and the authenticated owner', async () => {
  const { fetch } = await run('photos search', { input: { date: '2024-02-29', text: 'lake & hill' } });
  const [url, request] = fetch.mock.calls[1];
  expect(Object.fromEntries(url.searchParams)).toMatchObject({ source: 'immich', time: '2024-02-29', text: 'lake & hill' });
  expect(request.headers.Authorization).toBe('Bearer synthetic');
});

it('returns a bounded error for a refused or unavailable server without retrying a write', async () => {
  const denied = await run('reflect save', { write: true, input: { id: 'private', revision: 2 }, status: 409, answer: 'private' });
  expect(denied.body).toEqual({ error: 'request_refused', status: 409 });
  expect(denied.fetch).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(denied.audit.mock.calls)).not.toContain('private');
  for (const env of [{ DSCLI_SESSION_TOKEN: '' }, { DSCLI_BACKEND_URL: 'http://external.invalid' }]) {
    const result = await run('context', { env });
    expect(result.exitCode).toBe(3);
    expect(result.fetch).not.toHaveBeenCalled();
  }
});

it('converts only supplied local documents using the browser formats and no network calls', async () => {
  const draft = { title: 'My chapter', body: 'A memory', people: 'Lee' };
  const file = await run('reflect write-story', { write: true, input: draft });
  const opened = await run('reviews read-story', { input: file.body });
  expect(opened.body.stories[0].title).toBe(draft.title);
  expect(opened.body.atlas.some(item => item.name === 'Lee')).toBe(true);
  const book = await run('context read-book', { input: { module: 'vision' } });
  expect(book.body.prompts.subject).toBeTruthy();
  const entry = { date: '2026-02-02', subject: 'A change' };
  const output = await run('plan write-book', { write: true, input: { module: 'vision', entries: [[entry]] } });
  const reopened = await run('context read-book', { input: { module: 'vision', ...output.body } });
  expect(reopened.body.entries[0][0]).toMatchObject(entry);
  for (const result of [file, opened, book, output, reopened]) expect(result.fetch).not.toHaveBeenCalled();
});
