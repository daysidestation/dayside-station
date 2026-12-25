import { describe, expect, it } from 'vitest';
import { run } from '../../../tools/config/demo-moments.mjs';

const WARNING = 'console.error(\'[WARN] some.font.missing {"file":"a.otf"}\');';
const failure = (script) => {
  try { run(process.execPath, ['-e', script]); } catch (error) { return error.message; }
  return null;
};

describe('why a new household could not be made', () => {
  it('says that the program was stopped, and by what, without its warnings', () => {
    expect(failure(`${WARNING} process.kill(process.pid, 'SIGKILL'); setInterval(() => {}, 1000);`))
      .toBe('The new household could not be made. The program that makes it was stopped by SIGKILL, which often means too little memory.');
    expect(failure("process.kill(process.pid, 'SIGTERM'); setInterval(() => {}, 1000);")).toMatch(/stopped by SIGTERM\.$/);
  });

  it('gives the program\'s own reason when it has one', () => {
    expect(failure(`${WARNING} console.error('No such person: winnie'); process.exitCode = 1;`))
      .toBe('The new household could not be made. No such person: winnie');
  });

  it('gives the exit code when only warnings were printed', () => {
    expect(failure(`${WARNING} process.exitCode = 3;`)).toBe('The new household could not be made. The program that makes it ended with code 3.');
  });

  it('says nothing when all went well, warnings or not', () => {
    expect(failure(WARNING)).toBeNull();
  });
});
