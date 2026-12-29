/**
 * StopIntakeSession - pause the phone and stop its audio on the screen it
 * was routed to.
 *
 * The screen is the one it was routed to; when nothing was routed this run,
 * its default screen if that screen reports showing it.
 *
 * The pause goes through SendIntakeCommand (it refreshes the observer). A
 * refused pause is logged and the screen is still stopped: the room goes
 * quiet either way. The session stays settled, so the phone resuming does
 * not route it again; a new session (after it ends) does.
 *
 * Error policy: EntityNotFoundError when the source has no session (404).
 *
 * Logs: intake.stop { sourceId, screen, paused, stoppedScreen }
 */

import { EntityNotFoundError } from '#domains/core/errors/index.mjs';
import { stopIfShowing, locateScreen } from './stopIfShowing.mjs';
import { routeFor } from '../intakeRouting.mjs';

export class StopIntakeSession {
  #registry;
  #screens;
  #routes;
  #sendIntakeCommand;
  #getConfig;
  #logger;

  /**
   * @param {{
   *   registry: import('../IntakeSessionRegistry.mjs').IntakeSessionRegistry,
   *   screens: import('../ports/IIntakeScreenLoader.mjs').IIntakeScreenLoader,
   *   routes: import('../IntakeRouteTable.mjs').IntakeRouteTable,
   *   sendIntakeCommand: { execute: (sourceId: string, command: string) => Promise<unknown> },
   *   getConfig?: () => unknown,
   *   logger?: object
   * }} deps
   */
  constructor({ registry, screens, routes, sendIntakeCommand, getConfig = () => null, logger } = {}) {
    if (!registry) throw new Error('StopIntakeSession: registry required');
    if (!screens) throw new Error('StopIntakeSession: screens required');
    if (!routes) throw new Error('StopIntakeSession: routes required');
    if (!sendIntakeCommand) throw new Error('StopIntakeSession: sendIntakeCommand required');
    this.#registry = registry;
    this.#screens = screens;
    this.#routes = routes;
    this.#sendIntakeCommand = sendIntakeCommand;
    this.#getConfig = getConfig;
    this.#logger = logger || console;
  }

  /**
   * @param {string} sourceId
   * @returns {Promise<{ ok: true, paused: boolean, screen: string|null }>}
   */
  async execute(sourceId) {
    if (!this.#registry.get(sourceId)) throw new EntityNotFoundError('IntakeSession', sourceId);

    // A hand stop overtakes an auto-route still loading (RouteNewIntakeSession).
    this.#routes.settle(sourceId);
    this.#routes.bump(sourceId);

    let paused = false;
    try {
      await this.#sendIntakeCommand.execute(sourceId, 'pause');
      paused = true;
    } catch (err) {
      this.#logger.warn?.('intake.stop.pause_failed', { sourceId, error: err?.message });
    }

    const { screen, known } = locateScreen({
      routes: this.#routes, screens: this.#screens, getConfig: this.#getConfig, sourceId, routeFor,
    });
    this.#routes.settle(sourceId);
    let stoppedScreen = false;
    if (screen) {
      stoppedScreen = await stopIfShowing(this.#screens, screen, `intake:${sourceId}`, this.#logger, sourceId, { routed: known });
      this.#routes.setScreen(sourceId, null);
    }
    this.#logger.info?.('intake.stop', { sourceId, screen, paused, stoppedScreen });
    return { ok: true, paused, screen };
  }
}

export default StopIntakeSession;
