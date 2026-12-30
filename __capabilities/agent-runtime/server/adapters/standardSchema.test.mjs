import Ajv from 'ajv';
import { describe, expect, it, vi } from 'vitest';
import { assertSchema, standardSchema } from './standardSchema.mjs';

const schema = (max = 3) => ({ type: 'object', required: ['n'], properties: { n: { type: 'number', maximum: max } } });

describe('standardSchema', () => {
  it('compiles a schema once, however often it is checked', () => {
    const compile = vi.spyOn(Ajv.prototype, 'compile');
    for (let i = 0; i < 5; i++) assertSchema({ n: 1 }, schema());
    expect(compile).toHaveBeenCalledTimes(1);
    compile.mockRestore();
  });
  it('checks a changed schema by its new rules, even when the same object was changed', () => {
    const own = schema();
    expect(() => assertSchema({ n: 5 }, own, 'count')).toThrow('Invalid count: /n must be <= 3');
    own.properties.n.maximum = 10;
    expect(assertSchema({ n: 5 }, own)).toEqual({ n: 5 });
  });
  it('hands out copies, so a reader cannot change the rules', () => {
    standardSchema(schema())['~standard'].jsonSchema.input().properties.n.maximum = 100;
    expect(() => assertSchema({ n: 5 }, schema())).toThrow();
  });
});
