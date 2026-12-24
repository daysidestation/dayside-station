import { execFile, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { IDemoMoments } from '#apps/admin/ports/IDemoMoments.mjs';
import { currentDemoMoment, readDemoStart } from '#system/utils/demoStart.mjs';

const SCRIPT = 'tools/config/demo-moments.mjs';
const run = promisify(execFile);

/**
 * The `demo-moment` command, run beside the server.
 *
 * A start stops this server half way. So the command gets a session of its own
 * and writes to the station's log instead of a pipe to us, and how it goes is
 * read from the record it keeps (demoStart.mjs), by whichever server is up.
 */
export class DemoMomentCommand extends IDemoMoments {
  #place;
  #waitMs;
  #moments;

  /** `appRoot` is the folder of the application; `options` are more words for the command. */
  constructor({ dataDir, mediaDir, appRoot, options = [], waitMs = 15_000 }) {
    super();
    this.#place = { dataDir, mediaDir, appRoot, options };
    this.#waitMs = waitMs;
  }

  /** The list comes with the image, so it is asked for once. */
  list() {
    this.#moments ??= run(process.execPath, ['--no-warnings', SCRIPT, 'list', '--json'], { cwd: this.#place.appRoot })
      .then(({ stdout }) => JSON.parse(stdout))
      .catch(error => { this.#moments = null; throw error; });
    return this.#moments;
  }

  async progress() {
    const { dataDir } = this.#place;
    return { current: currentDemoMoment(dataDir), last: readDemoStart(dataDir) };
  }

  async start(id) {
    const { dataDir, mediaDir, appRoot, options } = this.#place;
    const child = spawn(process.execPath, ['--no-warnings', SCRIPT, 'start', id, '--data-dir', dataDir, '--media-dir', mediaDir, ...options],
      { cwd: appRoot, detached: true, stdio: ['ignore', 'inherit', 'inherit'] });
    let ended = false;
    for (const event of ['error', 'exit']) child.once(event, () => { ended = true; });
    child.unref();
    for (const until = Date.now() + this.#waitMs; Date.now() < until; await delay(50)) {
      const over = ended;
      if (child.pid && readDemoStart(dataDir)?.pid === child.pid) return true;
      if (over) return false;
    }
    return false;
  }
}
