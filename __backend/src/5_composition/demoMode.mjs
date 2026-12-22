/**
 * Demo mode: keeps a demo household's data in step with the clock.
 *
 * Today's budget, meals, workouts and notes only make sense if they are
 * generated while the demo runs. The generator runs once before the household
 * loads, then again through the day. It adds what has "happened" since and
 * leaves visitors' own entries alone.
 *
 * Never for a real household. It needs both DAYSIDE_DEMO_MODE=true and the
 * marker file that only the demo template carries; the generator checks the
 * marker again itself. It runs as a separate process, so a normal server
 * never loads any of its code.
 */
import path from 'node:path';
import { NodeCommandRunner } from '#adapters/process/NodeCommandRunner.mjs';
import { isDemoHousehold } from '#system/boot/runtimePaths.mjs';

const GENERATOR = path.join('tools', 'config', 'seed-demo-activity.mjs');
const REFRESH_MS = 15 * 60 * 1000;
const RUN_LIMIT_MS = 10 * 60 * 1000;

export async function startDemoMode({
  env, dataDir, mediaDir, repoRoot, logger, refreshMs = REFRESH_MS, runner = new NodeCommandRunner(),
}) {
  if (env.DAYSIDE_DEMO_MODE !== 'true') return null;
  if (!isDemoHousehold(dataDir)) {
    logger.error('demo.refused', { reason: 'DAYSIDE_DEMO_MODE is on, but this household is not marked as a demo. Nothing was generated.' });
    return null;
  }

  const args = ['--no-warnings', path.join(repoRoot, GENERATOR), '--data-dir', dataDir, '--media-dir', mediaDir];
  let running = null;
  const listeners = [];
  const generate = () => {
    running ??= (async () => {
      const startedAt = Date.now();
      try {
        await runner.run(process.execPath, args, { timeout: RUN_LIMIT_MS, maxBuffer: 16 * 1024 * 1024 });
        for (const listener of listeners) listener();
        logger.info('demo.generated', { ms: Date.now() - startedAt });
      } catch (error) {
        logger.error('demo.generate_failed', { ms: Date.now() - startedAt, error: String(error?.stderr || error?.message || error).slice(-2000) });
      } finally {
        running = null;
      }
    })();
    return running;
  };

  await generate();
  const timer = setInterval(generate, refreshMs);
  timer.unref?.();
  return {
    generate,
    /** Calls back after each run, for services that keep files in memory. */
    onGenerated: (listener) => { listeners.push(listener); },
    stop: () => clearInterval(timer),
  };
}
