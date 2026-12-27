/**
 * What input.yml says of a pad, for the two that read it. A controller's `gamepad:` names each control by
 * what EmulatorJS calls the button or stick the pad has it on. EmulatorJS gets those names; every screen of
 * ours gets the same pad at the standard places. One list serves both, so menus and games cannot differ.
 *
 * Button names hold for a pad the browser has no standard mapping for. With one, the browser has already put
 * the buttons right, and only the stick entries (a D-pad that reports as a stick) still count.
 */
import { gamepadControllers } from './controllerStatus.js';
import { GAMEPAD_DEFAULT, SEMANTIC_INDEX } from './buildEjsControls.js';

/** EmulatorJS's names in the order of the button numbers it reads (`buttonLabels`, 4.2.3). */
const BUTTON_NAMES = ['BUTTON_1', 'BUTTON_2', 'BUTTON_3', 'BUTTON_4', 'LEFT_TOP_SHOULDER', 'RIGHT_TOP_SHOULDER', 'LEFT_BOTTOM_SHOULDER',
  'RIGHT_BOTTOM_SHOULDER', 'SELECT', 'START', 'LEFT_STICK', 'RIGHT_STICK', 'DPAD_UP', 'DPAD_DOWN', 'DPAD_LEFT', 'DPAD_RIGHT'];
const isButton = name => BUTTON_NAMES.includes(name);

function overrides(controllers) {
  return gamepadControllers(controllers).flatMap(({ match, gamepad }) => {
    if (!match || !gamepad) return [];
    let pattern;
    try { pattern = new RegExp(match, 'i'); } catch { return []; }
    const names = Object.fromEntries(Object.entries(gamepad)
      .filter(([control, name]) => control in SEMANTIC_INDEX && name).map(([control, name]) => [SEMANTIC_INDEX[control], String(name)]));
    return [{ match: pattern, names }];
  });
}

/** For `describePads`: the pads whose button numbers input.yml gives. */
export function describedPads(controllers) {
  return overrides(controllers).filter(({ names }) => Object.values(names).some(isButton)).map(({ match, names }) => ({
    match,
    buttons: Object.fromEntries(Object.entries({ ...GAMEPAD_DEFAULT, ...names }).filter(([, name]) => isButton(name))
      .map(([control, name]) => [BUTTON_NAMES.indexOf(GAMEPAD_DEFAULT[control]), BUTTON_NAMES.indexOf(name)])),
  }));
}

/**
 * The bindings of one player's port for the pad that plays there: EmulatorJS's own defaults, and over them
 * what input.yml says of that pad, if it says anything. A binding somebody chose in EmulatorJS's menu, one
 * that is neither a default nor in input.yml, is left alone.
 *
 * @returns {(pad: { id: string, mapping?: string }, port: Record<number, { value2?: string }>) => void}
 */
export function padBinder(controllers) {
  const known = overrides(controllers);
  return (pad, port) => {
    const names = known.find(({ match }) => match.test(pad.id))?.names ?? {};
    for (const [control, usual] of Object.entries(GAMEPAD_DEFAULT)) {
      // EmulatorJS takes away the controls a console does not have: they stay away.
      if (!port[control]) continue;
      const now = port[control].value2;
      if (now !== undefined && now !== usual && !known.some(entry => entry.names[control] === now)) continue;
      const own = names[control];
      port[control].value2 = own && !(pad.mapping === 'standard' && isButton(own)) ? own : usual;
    }
  };
}
