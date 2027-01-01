/**
 * MoveIntakeSession - play a phone's live audio on another screen, and stop
 * it on the screen it was routed to before.
 *
 * The old screen is the one this phone was routed to (auto-route or an
 * earlier move); when nothing was routed this run, its default screen if that
 * screen reports showing it. The old screen is stopped only when it may still
 * be showing this phone: one whose session reports other content is left alone.
 *
 * Error policy:
 *   - ValidationError for a missing or unknown screen (router → 400).
 *   - EntityNotFoundError when the source has no session (router → 404).
 *   - A load the screen refuses resolves `{ ok: false, error }` (router → 502);
 *     the old screen and the route stay as they were.
 * A failed stop of the old screen is logged, never thrown: the move landed.
 *
 * Logs: intake.move { sourceId, screen, previous, stoppedPrevious }
 */

import { ValidationError, EntityNotFoundError } from '#domains/core/errors/index.mjs';
import { stopIfShowing, locateScreen } from './stopIfShowing.mjs';
import { routeFor } from '../intakeRouting.mjs';

export class MoveIntakeSession {
  #registry;
  #screens;
  #routes;
  #getConfig;
  #logger;

  /**
   * @param {{
   *   registry: import('../IntakeSessionRegistry.mjs').IntakeSessionRegistry,
   *   screens: import('../ports/IIntakeScreenLoader.mjs').IIntakeScreenLoader,
   *   routes: import('../IntakeRouteTable.mjs').IntakeRouteTable,
   *   getConfig?: () => unknown,
   *   logger?: object
   * }} deps
   */
  constructor({ registry, screens, routes, getConfig = () => null, logger } = {}) {
    if (!registry) throw new Error('MoveIntakeSession: registry required');
    if (!screens) throw new Error('MoveIntakeSession: screens required');
    if (!routes) throw new Error('MoveIntakeSession: routes required');
    this.#registry = registry;
    this.#screens = screens;
    this.#routes = routes;
    this.#getConfig = getConfig;
    this.#logger = logger || console;
  }

  /**
   * @param {string} sourceId
   * @param {string} screen target device id
   * @returns {Promise<{ ok: boolean, screen: string, previous: string|null, error?: string }>}
   */
  async execute(sourceId, screen) {
    if (typeof screen !== 'string' || screen.trim().length === 0) {
      throw new ValidationError('screen is required', { code: 'INTAKE_SCREEN_REQUIRED', field: 'screen', value: screen });
    }
    const target = screen.trim();
    if (!this.#screens.hasScreen(target)) {
      throw new ValidationError(`unknown screen: ${target}`, { code: 'INTAKE_UNKNOWN_SCREEN', field: 'screen', value: target });
    }
    if (!this.#registry.get(sourceId)) throw new EntityNotFoundError('IntakeSession', sourceId);

    const contentId = `intake:${sourceId}`;
    // A hand move overtakes an auto-route still loading (RouteNewIntakeSession).
    this.#routes.settle(sourceId);
    this.#routes.bump(sourceId, target);
    const { screen: previous, known } = locateScreen({
      routes: this.#routes, screens: this.#screens, getConfig: this.#getConfig, sourceId, routeFor,
    });
    let result;
    try {
      result = await this.#screens.load(target, contentId, { sendKind: 'person' });
    } catch (err) {
      result = { ok: false, error: err?.message };
    }
    if (result?.ok !== true) {
      const error = result?.error ?? 'load failed';
      this.#logger.warn?.('intake.move', { sourceId, screen: target, previous, ok: false, error });
      return { ok: false, screen: target, previous, error };
    }

    this.#routes.settle(sourceId);
    this.#routes.setScreen(sourceId, target);
    let stoppedPrevious = false;
    if (previous && previous !== target) {
      stoppedPrevious = await stopIfShowing(this.#screens, previous, contentId, this.#logger, sourceId, { routed: known });
    }
    this.#logger.info?.('intake.move', { sourceId, screen: target, previous, stoppedPrevious, ok: true });
    return { ok: true, screen: target, previous };
  }
}

export default MoveIntakeSession;
