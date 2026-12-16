import { describe, expect, it } from 'vitest';
import { ruleModuleErrors } from './ruleModuleErrors.mjs';
import { diceRuleModule } from '../../../../../../__capabilities/gaming/portable/rulesets/dice/index.mjs';
import { jeopardyRuleModule } from '../../../../../../__capabilities/gaming/portable/rulesets/jeopardy/index.mjs';

describe('ruleModuleErrors', () => {
  it('collects each rule module\'s declared error codes, tagged with the module that declares them', () => {
    const a = { id: 'ruleset-a', errors: { not_ready_yet: { status: 422, refusal: 'start' } } };
    const b = { id: 'ruleset-b', errors: { bad_roll: { status: 422 } } };
    expect(ruleModuleErrors([a, b, { id: 'ruleset-c' }])).toEqual({
      not_ready_yet: { status: 422, refusal: 'start', ruleset: 'ruleset-a' },
      bad_roll: { status: 422, ruleset: 'ruleset-b' },
    });
  });

  it('refuses two modules declaring one code differently', () => {
    expect(() => ruleModuleErrors([{ id: 'a', errors: { x: { status: 422 } } }, { id: 'b', errors: { x: { status: 409 } } }])).toThrow(/x/);
  });

  // The statuses and the refusal the router used to hard-code, now declared by their modules.
  it('the installed modules keep the statuses and the start refusal they had', () => {
    const errors = ruleModuleErrors([diceRuleModule, jeopardyRuleModule]);
    expect(errors.invalid_dice_notation).toMatchObject({ status: 422, ruleset: 'dice' });
    expect(errors.buzzers_not_ready).toMatchObject({ status: 422, refusal: 'start', ruleset: 'jeopardy' });
  });
});
