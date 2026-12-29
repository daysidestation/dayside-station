import { describe, it, expect } from 'vitest';
import { IntakeCommand } from './IntakeCommand.mjs';
import { ValidationError } from '#domains/core/errors/index.mjs';

describe('IntakeCommand', () => {
  it('lists the allowed values, frozen', () => {
    expect(IntakeCommand.VALUES).toEqual(['play', 'pause', 'stop', 'next', 'previous']);
    expect(Object.isFrozen(IntakeCommand.VALUES)).toBe(true);
  });

  it.each(['play', 'pause', 'stop', 'next', 'previous'])('accepts %s', (v) => {
    const c = new IntakeCommand(v);
    expect(c.value).toBe(v);
    expect(c.toString()).toBe(v);
    expect(`${c}`).toBe(v);
  });

  it.each(['PLAY', 'seek', '', null, undefined, 1])('rejects %p', (v) => {
    try {
      new IntakeCommand(v);
      throw new Error('expected throw');
    } catch (e) {
      expect(e).toBeInstanceOf(ValidationError);
      expect(e.code).toBe('INVALID_INTAKE_COMMAND');
      expect(e.field).toBe('command');
    }
  });

  it('compares by value', () => {
    const c = new IntakeCommand('play');
    expect(c.equals(new IntakeCommand('play'))).toBe(true);
    expect(c.equals(new IntakeCommand('pause'))).toBe(false);
    expect(c.equals('play')).toBe(false);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(new IntakeCommand('stop'))).toBe(true);
  });
});
