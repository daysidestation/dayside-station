// @vitest-environment node
/**
 * The gateway hands an operation whatever input the guest sent: it has no input check of its own.
 * So no app may be connected to it until a registration carries an input check
 * (__docs/reference/sharing/guest-architecture.md, "An app offers a guest operation by registering it").
 * Whoever adds that check replaces this test with one of the check itself.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const REVIEWED = [
  '__app_modules/learning/school/prototypes/tutor-media/station.case.mjs',
  '__capabilities/connectivity/server/application/Transports.mjs',
  '__capabilities/connectivity/services/relay/cloudflare/relay.mjs', // a trial with an empty operations map
  '__capabilities/sharing/prototypes/two-homes/station.mjs',
];

it('IF12.2: only prototypes and an empty trial build a guest gateway while operations have no input check', () => {
  const files = execFileSync('git', ['ls-files', '--', '*.mjs', '*.js', '*.jsx'], { encoding: 'utf8', maxBuffer: 1 << 26 })
    .split('\n').filter(file => file && !/\.test\./.test(file) && !file.startsWith('_deleteme/'));
  const builders = files.filter(file => {
    let text;
    try { text = readFileSync(file, 'utf8'); } catch { return false; }
    return /new (GuestGateway|Transports)\(/.test(text);
  });
  expect(builders.sort(), 'an installed guest operation needs an input check first').toEqual(REVIEWED);
  const trial = readFileSync(REVIEWED[2], 'utf8');
  expect(trial).toMatch(/new Transports\(\{[^\n]*operations: new Map\(\) \}\)/);
});
