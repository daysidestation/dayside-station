import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = name => readFileSync(new URL(`../../../${name}`, import.meta.url), 'utf8');

it('ships the setup templates in git and in the image', () => {
  expect(read('.gitignore')).toMatch(/^!__config\/\*\*$/m);
  expect(read('tools/docker/Dockerfile.dockerignore')).toMatch(/^!__config\/templates\/\*\*\/\*\.yml$/m);
  expect(read('tools/docker/Dockerfile')).toMatch(/^COPY --chown=node:node __config\/templates\/ /m);
});
