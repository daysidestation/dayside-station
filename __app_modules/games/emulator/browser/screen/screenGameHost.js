/**
 * What a screen grants a game that was sent to it (GameHost, player/gameHost.js).
 *
 * The player is the one the server names for this send (`viewer.sent`), and only in the game that was sent. Everyone
 * else plays as nobody: the address, the page and a sign-in on this screen name no player.
 */
import { activitiesTakenAs } from '../../../../../__capabilities/screen-host/browser/publishers.mjs';
import { createMeteredStandaloneGate } from '../player/gameHost.js';
import { getDeviceId } from '../../../../../frontend/src/lib/deviceIdentity.js';

/** How a save may end when the screen is asked to close. `deferred`: it is on this device and goes out next time. */
const MAY_LEAVE = new Set(['ok', 'skipped', 'deferred']);

/** The send that opened this game here, or null. */
function sentAs({ viewer, game }) {
  const sent = viewer?.sent;
  return sent && game && sent.system === game.system && sent.gameId === game.id ? sent : null;
}

/** Who this send lets play the game with their saves, or null. */
export function playerOf({ viewer, game }) {
  return game?.savesHere === false ? null : sentAs({ viewer, game })?.player ?? null;
}

/**
 * @param {object} options
 * @param {() => void} [options.leave]  closes the app
 * @param {() => void} [options.timeUp]  the play time is used up
 * @param {(words: { title: string, detail: string }) => void} [options.refused]  the game may not start now
 * @param {(launch: object) => void} [options.launched]  a game is on the screen (GameHost `onLaunched`)
 * @param {(state: 'playing'|'paused') => void} [options.playState]
 * @param {() => string|null} [options.closing]  why the game is closed (GameHost `closing`)
 * @param {string} [options.pageId]     `fleet:<id>` on a named screen, else this browser's own id
 */
export function screenGameHost({ leave = () => {}, timeUp = () => {}, refused = null, closing = () => null, launched = null, playState = null, pageId = getDeviceId() } = {}) {
  const screen = /^fleet:(.+)$/.exec(pageId)?.[1] ?? null;
  return {
    surface: 'browser-emulator',
    deviceId: screen ?? pageId.replace(/[^A-Za-z0-9_-]/g, '-'),
    requestDevice: screen ? pageId : null,
    logNamespace: 'screen-game',
    identity: { current: playerOf },
    sent: sentAs,
    closing,
    onLaunched: launched,
    onPlayState: playState,
    // ScreenGameActivity shows the game, as long as the station listens to this page.
    activityBy: () => (screen && activitiesTakenAs(screen) ? 'screen' : null),
    createGate: (game, options) => {
      const gate = createMeteredStandaloneGate(game, options);
      gate.onChange?.(({ state }) => { if (state === 'depleted') timeUp(); });
      return gate;
    },
    leaveWhenKept: true,
    escapeOpensMenu: true,
    followsScreenVolume: true,
    unsavable: 'anyone',
    chrome: { fullscreenClass: () => 'fitness-emulator-fullscreen screen-game-fullscreen', onExit: leave },
    onStartRefused: refused,
    onLaunchEnded: (reason) => { if (reason !== 'unmounted') leave(); },
  };
}

/** The screen's question before it closes: save first, and stay when the save is refused. */
export const closeCheck = (barrier) => async () => {
  const save = barrier();
  return { allow: !save || MAY_LEAVE.has((await save())?.status) };
};
