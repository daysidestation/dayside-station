import { TRANSPORT_ACTIONS, QUEUE_OPS, CONFIG_SETTINGS, INPUT_ACTIONS, LOAD_CONTENT_QUEUE_OPS } from '@shared-contracts/media/commands.mjs';
import { READING_ACTIONS } from '@shared-contracts/media/reading.mjs';
import { deriveCapabilities, handlerFor } from './handlerTable.js';

/**
 * The screen framework's handler table (what useScreenCommands runs through DeviceCommandReceiver): it treats the whole
 * contract alike, every transport action, config setting and input press, every queue op (a load puts content on the
 * screen, an edit changes the queue), a display and every reading action, each through the one `handle` that puts
 * it on the ActionBus. Reading is advertised whether or not a document is open: a load checks for it before it
 * sends a document here, and a reading command with no document open is refused NO_DOCUMENT.
 * `other` is the commands the contract does not list (system, session, handoff, adopt-snapshot, activity).
 */
export function screenHandlerTable(handle) {
  return {
    transport: handlerFor(TRANSPORT_ACTIONS, handle),
    queue: handlerFor(QUEUE_OPS.filter((op) => !LOAD_CONTENT_QUEUE_OPS.includes(op)), handle),
    config: handlerFor(CONFIG_SETTINGS, handle),
    input: handlerFor(INPUT_ACTIONS, handle),
    load: handlerFor([...LOAD_CONTENT_QUEUE_OPS, 'display'], handle),
    reading: handlerFor(READING_ACTIONS, handle),
    other: handlerFor(['system', 'session', 'handoff', 'adopt-snapshot', 'activity'], handle),
  };
}

/**
 * What the screen framework's command receiver takes, advertised on its presence frame so a phone draws and a server
 * accepts only these: DERIVED from the handler table above, not listed beside it.
 * screenCapabilities.test.jsx drives each advertised word through useScreenCommands, so a word the handler does not
 * act on fails there.
 */
export const SCREEN_COMMAND_CAPABILITIES = Object.freeze(Object.fromEntries(
  Object.entries(deriveCapabilities(screenHandlerTable(() => undefined))).map(([group, words]) => [group, Object.freeze(words)]),
));

export default SCREEN_COMMAND_CAPABILITIES;
