/**
 * IntakeContainer - DI wiring for audio intake (a phone streaming to a
 * playback hub as if it were a speaker).
 *
 * Constructed at backend boot with the production gateway adapter, the event
 * publisher and the application scheduler. Exposes:
 *   - One memoized getter per use case.
 *   - .registry (the live sessions) and .observer (the long-running poller).
 *   - .start() / .stop() — lifecycle hooks invoked from composition.
 *
 * Screens (optional `screens`, IIntakeScreenLoader, plus `getRoutingConfig`
 * → media/intake.yml): every event the observer publishes is also handed to
 * RouteNewIntakeSession, which plays a newly playing phone on its default
 * screen. moveIntakeSession / stopIntakeSession / routeNewIntakeSession are
 * null without screens.
 */

import { isAudioIntakeGateway } from './ports/IAudioIntakeGateway.mjs';
import { IntakeSessionRegistry } from './IntakeSessionRegistry.mjs';
import { IntakeObserver } from './runtime/IntakeObserver.mjs';
import { ListIntakeSessions } from './usecases/ListIntakeSessions.mjs';
import { GetIntakeSession } from './usecases/GetIntakeSession.mjs';
import { SendIntakeCommand } from './usecases/SendIntakeCommand.mjs';
import { OpenIntakeStream } from './usecases/OpenIntakeStream.mjs';
import { isIntakeScreenLoader } from './ports/IIntakeScreenLoader.mjs';
import { IntakeRouteTable } from './IntakeRouteTable.mjs';
import { RouteNewIntakeSession } from './usecases/RouteNewIntakeSession.mjs';
import { MoveIntakeSession } from './usecases/MoveIntakeSession.mjs';
import { StopIntakeSession } from './usecases/StopIntakeSession.mjs';

export class IntakeContainer {
  /** @type {import('./ports/IAudioIntakeGateway.mjs').IAudioIntakeGateway} */ #gateway;
  /** @type {{ publish: Function }} */ #eventPublisher;
  /** @type {{ wait: (ms:number)=>Promise<void> }} */ #scheduler;
  /** @type {object} */ #logger;
  /** @type {() => number} */ #clock;
  /** @type {object} */ #observerOptions;
  /** @type {import('./ports/IIntakeScreenLoader.mjs').IIntakeScreenLoader|null} */ #screens;
  /** @type {() => unknown} */ #getRoutingConfig;

  #registry;
  #observer;
  #listIntakeSessions;
  #getIntakeSession;
  #sendIntakeCommand;
  #openIntakeStream;
  #routes;
  #routeNewIntakeSession;
  #moveIntakeSession;
  #stopIntakeSession;

  /**
   * @param {{
   *   gateway: import('./ports/IAudioIntakeGateway.mjs').IAudioIntakeGateway,
   *   eventPublisher: { publish: Function },
   *   scheduler: { wait: (ms:number)=>Promise<void> },
   *   logger?: object,
   *   clock?: () => number,
   *   observerOptions?: { intervalMs?: number, resyncIntervalMs?: number, maxBackoffMs?: number },
   *   screens?: import('./ports/IIntakeScreenLoader.mjs').IIntakeScreenLoader|null,
   *   getRoutingConfig?: () => unknown
   * }} deps
   */
  constructor({
    gateway, eventPublisher, scheduler, logger, clock = () => Date.now(), observerOptions = {},
    screens = null, getRoutingConfig = () => null,
  } = {}) {
    if (!isAudioIntakeGateway(gateway)) throw new Error('IntakeContainer: gateway required (IAudioIntakeGateway)');
    if (!eventPublisher || typeof eventPublisher.publish !== 'function') {
      throw new Error('IntakeContainer: eventPublisher with publish() required');
    }
    if (!scheduler || typeof scheduler.wait !== 'function') {
      throw new Error('IntakeContainer: scheduler required');
    }
    this.#gateway = gateway;
    this.#eventPublisher = eventPublisher;
    this.#scheduler = scheduler;
    this.#logger = logger || console;
    this.#clock = clock;
    this.#observerOptions = observerOptions;
    if (screens != null && !isIntakeScreenLoader(screens)) {
      throw new Error('IntakeContainer: screens must implement IIntakeScreenLoader');
    }
    this.#screens = screens;
    this.#getRoutingConfig = getRoutingConfig;
  }

  /** @returns {IntakeSessionRegistry} */
  get registry() {
    if (!this.#registry) this.#registry = new IntakeSessionRegistry();
    return this.#registry;
  }

  /** @returns {IntakeObserver} */
  get observer() {
    if (!this.#observer) {
      this.#observer = new IntakeObserver({
        gateway: this.#gateway,
        registry: this.registry,
        eventPublisher: this.#routingPublisher(),
        scheduler: this.#scheduler,
        clock: this.#clock,
        logger: this.#logger,
        ...this.#observerOptions,
      });
    }
    return this.#observer;
  }

  /**
   * The observer's publisher: the bus first, then auto-routing. Routing runs
   * in the background and never throws (RouteNewIntakeSession.handle).
   */
  #routingPublisher() {
    const publisher = this.#eventPublisher;
    return {
      publish: (event) => {
        try {
          publisher.publish(event);
        } finally {
          const route = this.routeNewIntakeSession;
          if (route) route.handle(event).catch(() => {});
        }
      },
    };
  }

  /** @returns {IntakeRouteTable} where each phone's audio is routed */
  get routes() {
    if (!this.#routes) this.#routes = new IntakeRouteTable();
    return this.#routes;
  }

  /** @returns {RouteNewIntakeSession|null} null without screens */
  get routeNewIntakeSession() {
    if (!this.#screens) return null;
    if (!this.#routeNewIntakeSession) {
      this.#routeNewIntakeSession = new RouteNewIntakeSession({
        screens: this.#screens,
        routes: this.routes,
        getConfig: this.#getRoutingConfig,
        isArmed: () => this.observer.hasObserved,
        logger: this.#logger,
      });
    }
    return this.#routeNewIntakeSession;
  }

  /** @returns {MoveIntakeSession|null} null without screens */
  get moveIntakeSession() {
    if (!this.#screens) return null;
    if (!this.#moveIntakeSession) {
      this.#moveIntakeSession = new MoveIntakeSession({
        registry: this.registry,
        screens: this.#screens,
        routes: this.routes,
        getConfig: this.#getRoutingConfig,
        logger: this.#logger,
      });
    }
    return this.#moveIntakeSession;
  }

  /** @returns {StopIntakeSession|null} null without screens */
  get stopIntakeSession() {
    if (!this.#screens) return null;
    if (!this.#stopIntakeSession) {
      this.#stopIntakeSession = new StopIntakeSession({
        registry: this.registry,
        screens: this.#screens,
        routes: this.routes,
        sendIntakeCommand: this.sendIntakeCommand,
        getConfig: this.#getRoutingConfig,
        logger: this.#logger,
      });
    }
    return this.#stopIntakeSession;
  }

  /** @returns {ListIntakeSessions} */
  get listIntakeSessions() {
    if (!this.#listIntakeSessions) {
      this.#listIntakeSessions = new ListIntakeSessions({ registry: this.registry, clock: this.#clock });
    }
    return this.#listIntakeSessions;
  }

  /** @returns {GetIntakeSession} */
  get getIntakeSession() {
    if (!this.#getIntakeSession) {
      this.#getIntakeSession = new GetIntakeSession({ registry: this.registry, clock: this.#clock });
    }
    return this.#getIntakeSession;
  }

  /**
   * A command that lands asks the observer for a tick, so screens settle on
   * the phone's new state at once instead of on the next poll.
   * @returns {SendIntakeCommand}
   */
  get sendIntakeCommand() {
    if (!this.#sendIntakeCommand) {
      this.#sendIntakeCommand = new SendIntakeCommand({
        gateway: this.#gateway,
        refresh: () => this.observer.refresh(),
        logger: this.#logger,
      });
    }
    return this.#sendIntakeCommand;
  }

  /** @returns {OpenIntakeStream} */
  get openIntakeStream() {
    if (!this.#openIntakeStream) {
      this.#openIntakeStream = new OpenIntakeStream({ gateway: this.#gateway });
    }
    return this.#openIntakeStream;
  }

  /** Start long-running services. Invoked from composition. */
  async start() {
    this.observer.start();
  }

  /** Stop long-running services cleanly. Awaits in-flight iterations. */
  async stop() {
    if (this.#observer) {
      await this.#observer.stop();
    }
  }
}

export default IntakeContainer;
