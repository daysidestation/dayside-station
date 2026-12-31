import { describe, it, expect, beforeEach } from 'vitest';
import { CadenceCheck } from "../../../../__app_modules/personal/life/server/application/agents/lifeplan-guide/assignments/CadenceCheck.mjs";

describe('CadenceCheck', () => {
  it('has correct static properties', () => {
    expect(CadenceCheck.id).toBe('cadence-check');
    expect(CadenceCheck.schedule).toBeDefined();
  });

  describe('gather', () => {
    it('collects ceremony status and drift data', async () => {
      const check = new CadenceCheck();
      const mockTools = [
        { name: 'check_ceremony_status', execute: async () => ({
          ceremonies: [
            { type: 'cycle_retro', isDue: true, isCompleted: false, isOverdue: true },
            { type: 'unit_intention', isDue: true, isCompleted: true, isOverdue: false },
          ],
        })},
        { name: 'get_value_allocation', execute: async () => ({
          correlation: 0.4, status: 'drifting',
        })},
        { name: 'get_plan', execute: async () => ({
          goals: [{ id: 'g1', name: 'Run marathon', state: 'active' }],
        })},
      ];

      const result = await check.gather({ tools: mockTools, userId: 'test', memory: { get: () => null }, logger: console });
      expect(result.ceremonyStatus).toBeDefined();
      expect(result.ceremonyStatus.ceremonies).toHaveLength(2);
    });

    it('returns nothing_actionable when all ceremonies complete and no drift', async () => {
      const check = new CadenceCheck();
      const mockTools = [
        { name: 'check_ceremony_status', execute: async () => ({
          ceremonies: [
            { type: 'unit_intention', isDue: true, isCompleted: true, isOverdue: false },
          ],
        })},
        { name: 'get_value_allocation', execute: async () => ({
          correlation: 0.9, status: 'aligned',
        })},
        { name: 'get_plan', execute: async () => ({
          goals: [],
        })},
      ];

      const result = await check.gather({ tools: mockTools, userId: 'test', memory: { get: () => null }, logger: console });
      expect(result.nothing_actionable).toBe(true);
    });
  });

  describe('validate', () => {
    const answer = { message: 'Two ceremonies are overdue.', actions: [{ label: 'Start', action: 'start_ceremony', data: { type: 'unit_intention' } }] };
    const json = JSON.stringify(answer, null, 2);
    const validate = (output, logger) => new CadenceCheck().validate({ output }, { nothing_actionable: false }, logger);

    it.each([
      ['bare JSON', json],
      ['a json code fence', '```json\n' + json + '\n```'],
      ['a plain code fence with space around it', '\n```\n' + json + '\n```\n'],
    ])('reads %s', async (_name, output) => {
      expect(await validate(output)).toEqual(answer);
    });

    it('refuses prose, and logs its shape but not its text', async () => {
      const logged = [];
      await expect(validate('Your retro is overdue.', { warn: (...line) => logged.push(line) })).rejects.toThrow('not valid JSON');
      expect(logged).toEqual([['cadence-check.output_unreadable', { length: 22, fenced: false }]]);
    });

    it.each(['null', '{"message":"Hi"}'])('refuses %s as incomplete', async (output) => {
      await expect(validate(output)).rejects.toThrow('missing message or actions');
    });
  });
});
