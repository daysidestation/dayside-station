import { TRANSPORT_ACTIONS, QUEUE_OPS, CONFIG_SETTINGS, INPUT_ACTIONS, LOAD_CONTENT_QUEUE_OPS } from '@shared-contracts/media/commands.mjs';

/**
 * What the screen framework's command receiver takes (useScreenCommands), advertised on its presence frame so a
 * phone draws and a server accepts only these. It takes the whole contract: every transport action, config
 * setting and input press, every queue op (a load puts content on the screen, an edit changes the queue), and a
 * display. screenCapabilities.test.jsx drives each advertised word through useScreenCommands, so a word added
 * here that the handler does not act on fails there.
 */
export const SCREEN_COMMAND_CAPABILITIES = Object.freeze({
  transport: Object.freeze([...TRANSPORT_ACTIONS]),
  queue: Object.freeze(QUEUE_OPS.filter((op) => !LOAD_CONTENT_QUEUE_OPS.includes(op))),
  config: Object.freeze([...CONFIG_SETTINGS]),
  input: Object.freeze([...INPUT_ACTIONS]),
  load: Object.freeze([...LOAD_CONTENT_QUEUE_OPS, 'display']),
});

export default SCREEN_COMMAND_CAPABILITIES;
