import { expect, it } from 'vitest';
import { SAID_BYTES_MAX as API_SAID_BYTES_MAX } from './requestPolicy.mjs';
import { SAID_BYTES_MAX } from '../domain/agendaPolicy.mjs';

it("the API refuses the planner's words at the size the use cases keep", () => {
  expect(API_SAID_BYTES_MAX).toBe(SAID_BYTES_MAX);
});
