import { createRunAuthorized } from './application/authorize.mjs';

export function createAuthorization(ports) {
  return Object.freeze({ runAuthorized: createRunAuthorized(ports) });
}
