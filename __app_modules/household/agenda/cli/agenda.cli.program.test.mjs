import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runAgendaCli } from './agenda.cli.mjs';

const env = { DAYSIDE_AGENDA_TOKEN: 'token-1' };
const server = 'http://agenda.invalid';
let dir;
let calls;
let out;

function fakeFetch(answers) {
  return async (url, init) => {
    calls.push({ url: String(url), init, body: JSON.parse(init.body) });
    const { status = 200, body } = answers.shift();
    return { ok: status < 400, status, json: async () => body };
  };
}
const stdout = { write: (text) => out.push(text) };
const run = (args, answers) => runAgendaCli(['program', ...args], { fetchImpl: fakeFetch(answers), env, stdout });

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-cli-'));
  calls = [];
  out = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('agenda program', () => {
  it('saves the dry run privately and prints the digest apply needs', async () => {
    const output = path.join(dir, 'dry-run.json');
    const report = { program: {}, report: { blockers: [] } };
    await run(['dry-run', '--server', server, '--series', 'series-1', '--meeting-day', 'friday', '--output', output], [
      { body: report },
    ]);
    expect(calls[0].url).toBe('http://agenda.invalid/api/v1/admin/content/agendas/series-1/program-migration/dry-run');
    expect(calls[0].init.headers.Authorization).toBe('Bearer token-1');
    expect(calls[0].body).toEqual({ meetingDay: 'friday' });
    const text = readFileSync(output, 'utf8');
    expect(statSync(output).mode & 0o777).toBe(0o600);
    const digest = createHash('sha256').update(text).digest('hex');
    expect(JSON.parse(out[0])).toEqual({ digest, blockers: 0, review: output });
  });

  it('applies with the reviewed digest and rolls back a named backup', async () => {
    const digest = 'b'.repeat(64);
    const applyArgs = ['apply', '--server', server, '--series', 'series-1', '--meeting-day', 'friday'];
    await run([...applyArgs, '--review-digest', digest], [{ body: { backup: 'pre-program-2026-12-08' } }]);
    expect(calls[0].body).toEqual({ meetingDay: 'friday', reviewDigest: digest });
    await run(['rollback', '--server', server, '--series', 'series-1', '--backup', 'pre-program-2026-12-08'], [
      { body: { backup: 'pre-program-2026-12-08' } },
    ]);
    expect(calls[1].url).toMatch(/program-migration\/rollback$/);
    expect(calls[1].body).toEqual({ backup: 'pre-program-2026-12-08', force: false });
  });

  it('refuses without the review digest, and reports a refusal by its code', async () => {
    const args = ['apply', '--server', server, '--series', 'series-1', '--meeting-day', 'friday'];
    await expect(run(args, [])).rejects.toThrow(/review-digest/);
    const refused = run([...args, '--review-digest', 'c'.repeat(64)], [{ status: 409, body: { code: 'too_close' } }]);
    await expect(refused).rejects.toMatchObject({ code: 'too_close' });
  });
});
