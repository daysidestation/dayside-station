/**
 * One logger for the mix runtime, created lazily so importing a runtime
 * module never touches the logging transport. Tests swap it.
 */
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';

let logger = null;

export function getMixLogger() {
  if (!logger) logger = getLogger().child({ component: 'audio-mix' });
  return logger;
}

export function __setMixLoggerForTests(next) {
  logger = next;
}
