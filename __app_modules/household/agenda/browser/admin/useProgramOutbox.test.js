import { describe, expect, it, vi } from 'vitest';
import { programSender } from './useProgramOutbox.js';

function httpError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

describe('programSender', () => {
  it('sends runs of commands together and each undo on its own, in order', async () => {
    const calls = [];
    const client = {
      commands: vi.fn(async (_id, commands) => {
        calls.push(['commands', commands.map((command) => command.op_id)]);
        return { document: { revision: 2, applied: commands.map((command) => command.op_id), rejected: [] } };
      }),
      undo: vi.fn(async (_id, undoes, opId) => {
        calls.push(['undo', undoes, opId]);
        return { document: { revision: 3, applied: [opId], rejected: [] } };
      }),
    };
    const send = programSender(client, 'series-a');
    const result = await send([
      { op_id: 'a', type: 'set-cell' },
      { op_id: 'b', type: 'set-cell' },
      { op_id: 'c', type: 'undo', undoes: 'a' },
      { op_id: 'd', type: 'set-cell' },
    ]);
    expect(calls).toEqual([['commands', ['a', 'b']], ['undo', 'a', 'c'], ['commands', ['d']]]);
    expect(result.applied).toEqual(['a', 'b', 'c', 'd']);
    expect(result.revision).toBe(3);
  });

  it('a refusal becomes a rejected command with its message; a network error throws', async () => {
    const conflict = httpError(409, 'undo_conflict', 'Undo the later change first');
    const refusing = { undo: vi.fn(async () => { throw conflict; }) };
    const result = await programSender(refusing, 's')([{ op_id: 'u', type: 'undo', undoes: 'a' }]);
    expect(result.rejected).toEqual([{ op_id: 'u', code: 'undo_conflict', message: 'Undo the later change first' }]);
    const offline = { commands: vi.fn(async () => { throw new TypeError('Failed to fetch'); }) };
    await expect(programSender(offline, 's')([{ op_id: 'a', type: 'set-cell' }])).rejects.toThrow('Failed to fetch');
  });

  const sendWith = (error) => {
    const client = { commands: vi.fn(async () => { throw error; }) };
    return programSender(client, 's')([{ op_id: 'a', type: 'set-cell' }]);
  };

  it.each([
    [409, 'held_occurrence'],
    [410, 'gone'],
    [422, 'unknown_row'],
    [400, 'invalid_command'],
    [404, 'not_found'],
  ])('%i %s is a refusal: the command leaves the queue', async (status, code) => {
    const result = await sendWith(httpError(status, code, 'server text'));
    expect(result.rejected).toEqual([{ op_id: 'a', code, message: 'server text' }]);
  });

  it.each([
    [400, 'bad_gateway_body'],
    [404, 'route_missing'],
    [408, 'timeout'],
    [429, 'rate_limited'],
    [500, 'internal'],
    [503, 'unavailable'],
  ])('%i %s may pass: the batch stays queued', async (status, code) => {
    const error = httpError(status, code, 'x');
    await expect(sendWith(error)).rejects.toBe(error);
    expect(error.signIn).toBeFalsy();
  });

  it.each([401, 403])('%i keeps the batch queued and asks to sign in again', async (status) => {
    const error = httpError(status, 'authorization_denied', 'x');
    await expect(sendWith(error)).rejects.toBe(error);
    expect(error.signIn).toBe(true);
  });
});
