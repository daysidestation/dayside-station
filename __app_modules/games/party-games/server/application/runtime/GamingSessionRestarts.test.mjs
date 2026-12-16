import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GamingSessionRestarts, restartableRulesets } from './GamingSessionRestarts.mjs';
import { YamlGamingSessionRestarts } from '../../adapters/persistence/YamlGamingSessionRestarts.mjs';
const roots = [];
// The ruleset declares whether its sessions restart (a rule module's `restartable`), never its name.
const restartable = (rulesetId) => rulesetId === 'quiz-rules';
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
it('recovers ordinary handoff after service reconstruction and deduplicates concurrent retries', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'gaming-restarts-')); roots.push(root);
  const old = { header: { ruleset: { id: 'quiz-rules' }, artifacts: { rules_definition: { id: 'quiz:pack' } }, seats: [{ id: 'red' }] }, state: { scores: { red: 900 } } };
  const fresh = { header: { session_id: 'game:new' }, state: { scores: { red: 0 } } };
  const preserved = structuredClone(old);
  const application = { resumeSession: vi.fn(async id => id === 'game:new' ? fresh : old), createSession: vi.fn(async () => fresh) };
  const service = new GamingSessionRestarts({ repository: new YamlGamingSessionRestarts({ restartsDir: root }), restartable });
  const [first, second] = await Promise.all([service.restart('game:old', application, {}), service.restart('game:old', application, {})]);
  expect(first).toEqual(fresh); expect(second).toEqual(fresh); expect(application.createSession).toHaveBeenCalledTimes(1);
  const recovered = new GamingSessionRestarts({ repository: new YamlGamingSessionRestarts({ restartsDir: root }), restartable });
  expect(await recovered.replacementFor('game:old')).toBe('game:new');
  expect(await recovered.restart('game:old', application, {})).toEqual(fresh);
  expect(application.createSession).toHaveBeenCalledTimes(1); expect(old).toEqual(preserved);
});
it('keeps diagnostic handoffs exclusively in memory', async () => {
  const repository = { get: vi.fn(), put: vi.fn() };
  const application = { resumeSession: async () => ({ header: { ruleset: { id: 'quiz-rules' } }, diagnostic: { definition_id: 'quiz:pack' } }), createSession: async () => ({ header: { session_id: 'diagnostic:new' } }) };
  const service = new GamingSessionRestarts({ repository, restartable });
  await service.restart('diagnostic:old', application, {});
  expect(await service.replacementFor('diagnostic:old')).toBe('diagnostic:new');
  expect(repository.get).not.toHaveBeenCalled(); expect(repository.put).not.toHaveBeenCalled();
  expect(await new GamingSessionRestarts({ repository }).replacementFor('diagnostic:old')).toBeNull();
});
it('refuses to restart a session whose ruleset does not declare it, and creates nothing', async () => {
  const application = { resumeSession: vi.fn(async () => ({ header: { ruleset: { id: 'other-rules' }, artifacts: { rules_definition: { id: 'other:pack' } } } })), createSession: vi.fn() };
  await expect(new GamingSessionRestarts({ restartable }).restart('game:old', application, {})).rejects.toMatchObject({ code: 'invalid_session_setup' });
  // With no answer about rulesets, none restarts.
  await expect(new GamingSessionRestarts().restart('game:old', { ...application, resumeSession: async () => ({ header: { ruleset: { id: 'quiz-rules' } } }) }, {})).rejects.toMatchObject({ code: 'invalid_session_setup' });
  expect(application.createSession).not.toHaveBeenCalled();
});
it('reads restartability from the rule modules it is given', () => {
  const restartable = restartableRulesets([{ id: 'a-rules', restartable: true }, { id: 'b-rules' }, { id: 'c-rules', restartable: 'yes' }]);
  expect(['a-rules', 'b-rules', 'c-rules', 'other', undefined].map(restartable)).toEqual([true, false, false, false, false]);
});
