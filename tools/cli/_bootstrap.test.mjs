import { describe, it, expect } from 'vitest';
import { adoptContainerEnvironment } from './_bootstrap.mjs';

// The container's entrypoint names the environment for the server it starts. A
// command run in that container afterwards starts without the name, and so read
// the installation's config without its environment file: no log store, among others.
describe('adoptContainerEnvironment', () => {
  it('names the container environment for a command started inside the container', () => {
    const env = {};
    adoptContainerEnvironment(env, true);
    expect(env.DAYSIDE_ENV).toBe('docker');
  });

  it('keeps an environment that is already named', () => {
    const env = { DAYSIDE_ENV: 'test' };
    adoptContainerEnvironment(env, true);
    expect(env.DAYSIDE_ENV).toBe('test');
  });

  it('names nothing outside a container', () => {
    const env = {};
    adoptContainerEnvironment(env, false);
    expect(env.DAYSIDE_ENV).toBeUndefined();
  });
});
