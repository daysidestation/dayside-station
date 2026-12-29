// @vitest-environment node
// Building the whole piano module or the app starts far more than this needs,
// so the wiring is read from their source, as the other wiring tests do.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8');
/** The text of a call, from `start` to its closing bracket. */
function call(source, start) {
  const from = source.indexOf(start);
  if (from < 0) throw new Error(`not found: ${start}`);
  let depth = 0;
  for (let i = source.indexOf('(', from); i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    if (source[i] === ')' && (depth -= 1) === 0) return source.slice(from, i + 1);
  }
  throw new Error(`no end: ${start}`);
}

describe('one medallion log for the coach and the economy', () => {
  const piano = read('../composition.mjs');
  const app = read('../../../../../__backend/src/app.mjs');

  it('the piano module builds it with the economy hook, gives it to the coach and hands it out', () => {
    expect(call(piano, 'const pianoMedallionLog = createPianoMedallionLog(')).toMatch(/\bonEvidenceChanged\b/);
    expect(piano.match(/createPianoMedallionLog\(/g)).toHaveLength(1);
    expect(call(piano, 'new PianoLearnCoachService(')).toMatch(/medallionLog: pianoMedallionLog\b/);
    expect(piano.slice(piano.lastIndexOf('return {'))).toMatch(/\bpianoMedallionLog\b/);
  });

  it('the app takes that log from the module and gives the same one to the achievement provider', () => {
    expect(app).toMatch(/const \{[^}]*\bpianoMedallionLog\b[^}]*\} = await createPianoModule\(/);
    expect(call(app, 'return createPianoAchievementEvidence(')).toMatch(/medallionLog: pianoMedallionLog\b/);
  });
});
