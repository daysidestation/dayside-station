import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PARTY_GAMES_PARTICIPANT_KEY } from './portable/participantConsumer.mjs';

/**
 * Party games' participant-consumer key (its consumer id and version, the schemas of
 * its launch result and preview) is published once, in portable/participantConsumer.mjs.
 * Its tests import that key; they never spell it, so a version bump is one edit. The
 * server consumer speaks the schemas, held to the key by participantConsumer.test.mjs.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const escape = (text) => text.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
const { consumer, outputSchema, previewSchema } = PARTY_GAMES_PARTICIPANT_KEY;
const family = (schema) => escape(schema.replace(/\/v\d+$/, '/v')) + '\\d+';
const SPELLED = new RegExp([
  `['"\`]${family(outputSchema)}['"\`]`,
  `['"\`]${family(previewSchema)}['"\`]`,
  `\\{\\s*id\\s*:\\s*['"\`]${escape(consumer.id)}['"\`]\\s*,\\s*version\\s*:`,
].join('|'));

function tests(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === 'node_modules' ? [] : tests(full);
    return /\.test\.(mjs|js|jsx)$/.test(name) ? [full] : [];
  });
}

describe('party games tests spell no participant-consumer key', () => {
  it('catches a spelled key, any version', () => {
    expect(SPELLED.test(`output:{schema:'${outputSchema}'}`)).toBe(true);
    expect(SPELLED.test(`{schema:"${previewSchema.replace(/\d+$/, '1')}"}`)).toBe(true);
    expect(SPELLED.test(`consumer:{id:'${consumer.id}',version:1}`)).toBe(true);
    expect(SPELLED.test('consumer:PARTY_GAMES_PARTICIPANT_KEY.consumer')).toBe(false);
  });

  it('none in a party games test', () => {
    const hits = tests(here).filter((file) => file !== fileURLToPath(import.meta.url)).flatMap((file) => readFileSync(file, 'utf8').split('\n')
      .map((line, index) => (SPELLED.test(line) ? `${path.relative(here, file)}:${index + 1}` : null)).filter(Boolean));
    expect(hits).toEqual([]);
  });
});
