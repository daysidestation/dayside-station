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

// The triggers and the two stick clicks: standard places input.yml has no control for.
const UNNAMED_PLACES = [6, 7, 10, 11];

/**
 * For `describePads`: the pads whose button numbers input.yml gives. A place it has no control for keeps its
 * own number, as every control does that an entry leaves out, unless the entry has another control there.
 */
export function describedPads(controllers) {
  return overrides(controllers).filter(({ names }) => Object.values(names).some(isButton)).map(({ match, names }) => {
    const buttons = Object.fromEntries(Object.entries({ ...GAMEPAD_DEFAULT, ...names }).filter(([, name]) => isButton(name))
      .map(([control, name]) => [BUTTON_NAMES.indexOf(GAMEPAD_DEFAULT[control]), BUTTON_NAMES.indexOf(name)]));
    const taken = new Set(Object.values(buttons));
    for (const place of UNNAMED_PLACES) if (!taken.has(place)) buttons[place] = place;
    return { match, buttons };
  });
}

/**
 * The bindings of one player's port for the pad that plays there: EmulatorJS's own defaults, and over them
 * what input.yml says of that pad, if it says anything. A binding somebody chose in EmulatorJS's menu is left
 * alone. During a game that is every binding other than the one set here. When a port is first seen its
 * bindings come from an earlier game, and nothing tells who set them: one that is a default or in input.yml
 * counts as set here, so a choice equal to one of those has to be made again in the next game.
 *
 * @returns {(pad: { id: string, mapping?: string }, port: Record<number, { value2?: string }>) => void}
 */
export function padBinder(controllers) {
  const known = overrides(controllers);
  const setHere = new WeakMap();
  return (pad, port) => {
    const last = setHere.get(port) ?? {};
    setHere.set(port, last);
    const names = known.find(({ match }) => match.test(pad.id))?.names ?? {};
    for (const [control, usual] of Object.entries(GAMEPAD_DEFAULT)) {
      // EmulatorJS takes away the controls a console does not have: they stay away.
      if (!port[control]) continue;
      const now = port[control].value2;
      const ours = control in last ? now === last[control] : now === undefined || now === usual || known.some(entry => entry.names[control] === now);
      // Once somebody has chosen, the control is theirs on this port for the rest of the game.
      if (!ours) { last[control] = null; continue; }
      const own = names[control];
      last[control] = port[control].value2 = own && !(pad.mapping === 'standard' && isButton(own)) ? own : usual;
    }
  };
}
