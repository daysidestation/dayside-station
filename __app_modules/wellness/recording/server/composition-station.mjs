import { isIP } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listenForRecordingDisplay } from './api/recordingDisplayListener.mjs';
import { isRecordingId } from './application/RecordingGrantStore.mjs';
import { createRecordingHttp } from './composition-http.mjs';
import { createRecordingRuntime, listenRecordingRuntime } from './composition-runtime.mjs';

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const loopback = '127.0.0.1';

/** The address to open on the filming screen, or null when only the reader knows this station's name. */
function screenAddress(displayAddress, host, port) {
  if (displayAddress !== undefined) return displayAddress;
  if (host === '0.0.0.0' || host === '::') return null;
  return `http://${isIP(host) === 6 ? `[${host}]` : host}:${port}/`;
}

function isPlainAddress(value) {
  const url = typeof value === 'string' && URL.canParse(value) ? new URL(value) : null;
  return ['http:', 'https:'].includes(url?.protocol) && value === `${url.origin}/`;
}

function readSettings({
  mode, root, participantId, instanceId, screenId, displayPort, displayHost = loopback, displayAddress,
}, reservedPorts) {
  if (mode !== 'synthetic') throw new Error('Recording mode must be synthetic');
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error('Recording root must be an absolute path');
  const inside = path.relative(repoRoot, root);
  if (inside !== '..' && !inside.startsWith('..' + path.sep)) throw new Error('Recording root must be outside the application folder');
  for (const [name, id] of Object.entries({ participantId, instanceId, screenId })) {
    if (!isRecordingId(id)) throw new Error(`Recording ${name} is missing or invalid`);
  }
  if (!Number.isInteger(displayPort) || displayPort < 1 || displayPort > 65535) throw new Error('Recording displayPort is missing or invalid');
  if (reservedPorts.includes(displayPort)) throw new Error('Recording displayPort belongs to the station');
  if (!isIP(displayHost)) throw new Error('Recording displayHost must be an IP address');
  if (displayAddress !== undefined && !isPlainAddress(displayAddress)) throw new Error('Recording displayAddress must look like http://station.example:3190/');
  return { recording: { mode, root, participantId }, instanceId, screenId, displayPort, displayHost, displayAddress };
}

/**
 * Recording for one station, or null when its config has no usable recording
 * block. An unusable block is logged and leaves the rest of the station alone.
 *
 * `checkAuthority(req)` asks the stored account whether the caller is still an
 * administrator. The routers refuse everything until `start()` has succeeded
 * and again once `close()` is called.
 *
 * `saveWorkout(workout)` turns a take that ended normally into a workout. It is
 * used only while `isDemoHousehold()` answers true; otherwise no reading is kept.
 *
 * `nameOf(personId)` gives the name an operator knows the filmed person by.
 */
export function createRecordingStation({
  config, householdId, checkAuthority, reservedPorts = [], isDemoHousehold = () => false, saveWorkout,
  nameOf = id => id, logger,
}) {
  if (config === undefined || config === null) return null;

  const saving = new Set();
  const inDemo = () => isDemoHousehold() === true;
  async function keepWorkout(workout) {
    const { instanceId } = settings;
    try {
      const { saved, reason } = inDemo() ? await saveWorkout(workout) : { saved: false, reason: 'not-demo' };
      if (saved) logger.info('recording.workout.saved', { instanceId });
      else logger.info('recording.workout.skipped', { instanceId, reason });
    } catch (error) {
      // The message could quote what was being saved.
      logger.error('recording.workout.failed', { instanceId, error: error.name, code: error.code });
    }
  }
  function trackWorkout(workout) {
    const task = keepWorkout(workout).finally(() => saving.delete(task));
    saving.add(task);
    return task;
  }

  let settings;
  let runtime;
  try {
    settings = readSettings(config, reservedPorts);
    runtime = createRecordingRuntime({ recording: settings.recording, ...(saveWorkout && inDemo() && { saveWorkout: trackWorkout }) });
    const provisioned = runtime.openOperatorScope({ authenticated: true, admin: true });
    if (provisioned.instanceId !== settings.instanceId) throw new Error('Recording root belongs to another instanceId');
  } catch (error) {
    logger.error('recording.config.invalid', { error: error.message, code: error.code });
    return null;
  }

  const { recording, instanceId, screenId, displayPort: port, displayHost: host } = settings;
  let running = false;
  let starting;
  let closing;
  let listener;
  let display;

  const http = createRecordingHttp({
    instanceId, screenId,
    runtime: {
      ...runtime,
      submitRecordingControl(...input) {
        if (!running) throw new Error('Recording is not running');
        return runtime.submitRecordingControl(...input);
      },
      async readRecordingOverview(scope) {
        const { participantId: id } = recording;
        return {
          participant: { id, name: nameOf(id) },
          display: { port, address: screenAddress(settings.displayAddress, host, port), stationOnly: !settings.displayAddress && /^(127\.|::1$)/.test(host) },
          ...await runtime.readRecordingOverview(scope, { screenId }),
        };
      },
    },
    // The house network can hold the admin role without anyone signing in.
    // Filming needs a person with a live session, in this station's household.
    async authorizeOperator(req) {
      if (!running || !req.user?.sid || req.householdId !== householdId) return null;
      const { allowed } = await checkAuthority(req);
      return { authenticated: true, admin: allowed === true };
    },
  });

  async function release() {
    running = false;
    const [shown, owned] = [display, listener];
    display = undefined;
    listener = undefined;
    try { await shown?.close(); } finally { await owned?.close(); }
    await Promise.all(saving);
  }

  function start() {
    starting ??= (async () => {
      try {
        listener = await listenRecordingRuntime({ recording, runtime, instanceId });
        display = await listenForRecordingDisplay({ router: http.display, host, port,
          onError: error => logger.error('recording.display.failed', { error: error.message, code: error.code }) });
        running = !closing;
        if (running) logger.info('recording.started', { mode: recording.mode, instanceId, screenId, displayHost: host, displayPort: port });
      } catch (error) {
        logger.error('recording.start.failed', { error: error.message, code: error.code });
        await release().catch(() => {});
      }
    })();
    return starting;
  }

  function close() {
    closing ??= (async () => {
      running = false;
      await starting;
      try {
        await release();
        logger.info('recording.closed', { instanceId });
      } catch (error) {
        logger.error('recording.close.failed', { error: error.message, code: error.code });
      }
    })();
    return closing;
  }

  return Object.freeze({
    /** The state of the current take, for a page that only shows it. An ended take is no longer open. */
    async readTake() {
      const take = await runtime.recordingHandbackStatus(runtime.openOperatorScope({ authenticated: true, admin: true }));
      return take && { state: take.state, open: !['ended', 'returning'].includes(take.state) };
    },
    operatorRouter: http.operator,
    controlRouter: http.control,
    start,
    close,
    /** Follow the station: start once its own port is bound, stop when it stops. */
    follow(server, signals = process) {
      server.once('listening', () => { void start(); });
      server.once('close', () => { void close(); });
      signals.once('SIGTERM', () => { void close(); });
    },
  });
}
