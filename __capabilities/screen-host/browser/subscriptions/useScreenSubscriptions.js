import { useEffect, useRef, useCallback, useMemo } from 'react';
import { useWebSocketSubscription } from '../../../../frontend/src/hooks/useWebSocket.js';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'ScreenSubscriptions' });
  return _logger;
}

/** How old an event heard while paused may be and still be opened. */
const MISSED_MS = 15_000;

/**
 * useScreenSubscriptions - Processes YAML subscription config into live WS listeners.
 *
 * Iterates subscription entries from the screen config, subscribes to the declared
 * WS topics via useWebSocketSubscription, checks event filters, resolves overlay
 * components from the widget registry, and calls showOverlay/dismissOverlay.
 *
 * YAML config format:
 *   subscriptions:
 *     midi:                       # WS topic name
 *       on:
 *         event: session_start    # Optional filter (omit to trigger on any message)
 *       response:
 *         overlay: piano          # Widget registry key
 *         mode: fullscreen        # Overlay mode (fullscreen|pip|toast)
 *         priority: high          # Optional overlay priority
 *         timeout: 3000           # Optional timeout (ms) for toast mode
 *       dismiss:
 *         event: session_end      # WS event that dismisses the overlay
 *         inactivity: 30          # Seconds of inactivity before auto-dismiss
 *
 * @param {object} subscriptions - The subscriptions block from screen YAML config
 * @param {function} showOverlay - From useScreenOverlay()
 * @param {function} dismissOverlay - From useScreenOverlay()
 * @param {object} widgetRegistry - From getWidgetRegistry()
 * @param {object} options - Optional config
 * @param {boolean} options.paused - Hear nothing, and close what a subscription opened (this screen is not in charge)
 * @param {boolean} options.catchUp - While paused, still listen, and open what was last asked for as soon as the pause ends
 * @param {Function|null} options.fullscreenComponent - What the fullscreen slot holds, so only a subscription's own is closed
 * @param {boolean} options.hasOverlay - Whether an overlay is currently active (for guard checks)
 */
export function useScreenSubscriptions(subscriptions, showOverlay, dismissOverlay, widgetRegistry, { hasOverlay = false, pip = null, paused = false, catchUp = false, fullscreenComponent, fullscreenIdentity, canOpenPiano = null } = {}) {
  const hasOverlayRef = useRef(hasOverlay);
  hasOverlayRef.current = hasOverlay;
  const pipRef = useRef(pip);
  pipRef.current = pip;
  // Normalize entries once; stable across renders unless config changes
  const entries = useMemo(() => {
    if (!subscriptions || typeof subscriptions !== 'object') return [];
    return Object.entries(subscriptions).map(([topic, cfg]) => ({
      topic,
      presentations: new WeakSet(),
      onEvent: cfg?.on?.event ?? null,
      overlay: cfg?.response?.overlay ?? null,
      mode: cfg?.response?.mode ?? 'fullscreen',
      priority: cfg?.response?.priority ?? undefined,
      timeout: cfg?.response?.timeout ?? undefined,
      pipConfig: cfg?.response?.pip ?? null,
      panelConfig: cfg?.response?.panel ?? null,
      target: cfg?.response?.target ?? null,
      dismissEvent: cfg?.dismiss?.event ?? null,
      dismissInactivity: cfg?.dismiss?.inactivity ?? null,
      guard: cfg?.guard ?? null,
      alsoOnEvent: cfg?.also_on?.event ?? null,
      alsoOnCondition: cfg?.also_on?.condition ?? null,
    }));
  }, [subscriptions]);

  // Collect all unique topics for a single WS subscription
  const topics = useMemo(() => entries.map((e) => e.topic), [entries]);

  // Ref to hold current entries so the callback doesn't go stale
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  // Inactivity timers keyed by topic
  const inactivityTimers = useRef({});

  // Clean up inactivity timers on unmount
  useEffect(() => {
    const timers = inactivityTimers.current;
    return () => {
      Object.values(timers).forEach(clearTimeout);
    };
  }, []);

  const fullscreenRef = useRef(fullscreenComponent);
  fullscreenRef.current = fullscreenComponent;
  const identityRef = useRef(fullscreenIdentity);
  identityRef.current = fullscreenIdentity;

  const scheduleDismiss = useCallback(entry => {
    const { topic, overlay, mode, dismissInactivity } = entry;
    clearTimeout(inactivityTimers.current[topic]);
    inactivityTimers.current[topic] = setTimeout(() => {
      delete inactivityTimers.current[topic];
      if (overlay === 'piano' && canOpenPiano && !canOpenPiano()) return;
      if (mode === 'fullscreen') {
        if (fullscreenRef.current !== undefined && fullscreenRef.current !== widgetRegistry.get(overlay)) return;
        // A command may have replaced this subscription with the same widget.
        if (identityRef.current !== undefined && !entry.presentations.has(identityRef.current?.props)) return;
      }
      dismissOverlay(mode);
    }, dismissInactivity * 1000);
  }, [canOpenPiano, widgetRegistry, dismissOverlay]);

  const handleMessage = useCallback((data) => {
    const eventName = data?.event ?? data?.data?.event ?? data?.type ?? null;
    const messageTopic = data?.topic ?? null;

    let matched = false;

    for (const entry of entriesRef.current) {
      // Match by topic
      if (messageTopic !== entry.topic) continue;

      matched = true;
      if (entry.overlay === 'piano' && canOpenPiano && !canOpenPiano()) continue;

      // Check dismiss event first
      if (entry.dismissEvent && eventName === entry.dismissEvent) {
        logger().debug('subscription.dismiss', { topic: entry.topic, dismissEvent: eventName, mode: entry.mode });
        if (entry.mode === 'pip' && pipRef.current) {
          pipRef.current.dismiss();
        } else {
          dismissOverlay(entry.mode);
        }
        // Clear any running inactivity timer for this topic
        if (inactivityTimers.current[entry.topic]) {
          clearTimeout(inactivityTimers.current[entry.topic]);
          delete inactivityTimers.current[entry.topic];
        }
        continue;
      }

      // Reset inactivity timer on any message from this topic (not just trigger events)
      if (entry.dismissInactivity != null && inactivityTimers.current[entry.topic]) {
        scheduleDismiss(entry);
      }

      // Guard check — skip if condition not met
      if (entry.guard === 'no_overlay' && hasOverlayRef.current) {
        logger().debug('subscription.guard-blocked', { topic: entry.topic, guard: entry.guard });
        continue;
      }

      // Check trigger filter
      if (entry.onEvent && eventName !== entry.onEvent) {
        // Check also_on as secondary trigger
        if (entry.alsoOnEvent && eventName === entry.alsoOnEvent) {
          if (entry.alsoOnCondition === 'no_overlay' && hasOverlayRef.current) {
            logger().debug('subscription.also-on-blocked', { topic: entry.topic, condition: entry.alsoOnCondition });
            continue;
          }
          // Fall through to show overlay
        } else {
          logger().debug('subscription.event-filtered', { topic: entry.topic, expected: entry.onEvent, received: eventName });
          continue;
        }
      }

      // Resolve component from registry
      const Component = entry.overlay ? widgetRegistry.get(entry.overlay) : null;
      if (!Component) {
        logger().warn('subscription.widget-not-found', { topic: entry.topic, overlay: entry.overlay });
        continue;
      }

      // Show the overlay — include onClose/onSessionEnd mapped to dismissOverlay
      // so components like PianoVisualizer get the callbacks they expect
      const dismissFn = () => dismissOverlay(entry.mode);
      if ((entry.mode === 'pip' || entry.mode === 'panel') && pipRef.current) {
        // Route to PipManager — it owns the dismiss timer
        const pipDismissFn = () => pipRef.current?.dismiss();
        const surfaceConfig = entry.mode === 'panel'
          ? { mode: 'panel', target: entry.target, ...(entry.panelConfig || {}) }
          : { mode: 'corner', ...(entry.pipConfig || {}) };
        if (entry.mode === 'panel') {
          logger().info('subscription.show-panel', { topic: entry.topic, overlay: entry.overlay, target: entry.target, event: eventName });
        } else {
          logger().info('subscription.show-pip', { topic: entry.topic, overlay: entry.overlay, event: eventName });
        }
        pipRef.current.show(Component, { ...data, onClose: pipDismissFn, onSessionEnd: pipDismissFn }, surfaceConfig);
        // PipManager owns the timeout — skip subscription-level inactivity timer
      } else {
        logger().info('subscription.show-overlay', { topic: entry.topic, overlay: entry.overlay, mode: entry.mode, event: eventName });
        if (entry.mode === 'fullscreen') openedRef.current = Component;
        const props = { ...data, onClose: dismissFn, onSessionEnd: dismissFn };
        entry.presentations.add(props);
        showOverlay(Component, props, {
          mode: entry.mode,
          ...(entry.mode === 'fullscreen' && widgetRegistry.getMeta && {
            widget: {name:entry.overlay, meta:widgetRegistry.getMeta(entry.overlay)},
          }),
          priority: entry.priority,
          timeout: entry.timeout,
        });

        // Start inactivity timer if configured
        if (entry.dismissInactivity != null && entry.dismissInactivity > 0) {
          scheduleDismiss(entry);
        }
      }
    }

    if (!matched) {
      logger().debug('subscription.no-match', { messageTopic, event: eventName, registeredTopics: entriesRef.current.map(e => e.topic) });
    }
  }, [showOverlay, dismissOverlay, widgetRegistry, canOpenPiano, scheduleDismiss]);

  useEffect(() => {
    if (!canOpenPiano || canOpenPiano()) return;
    for (const entry of entries) {
      if (entry.overlay !== 'piano') continue;
      clearTimeout(inactivityTimers.current[entry.topic]);
      delete inactivityTimers.current[entry.topic];
    }
  }, [canOpenPiano, entries]);

  // Paused: whatever these topics opened goes, and nothing else does (a player that a command started stays).
  const openedRef = useRef(null);
  useEffect(() => {
    if (!paused) return;
    Object.values(inactivityTimers.current).forEach(clearTimeout);
    inactivityTimers.current = {};
    if (openedRef.current && openedRef.current === fullscreenRef.current) dismissOverlay('fullscreen');
    openedRef.current = null;
  }, [paused, dismissOverlay]);

  const missed = useRef(null); // { data, at }: the last event heard while paused that would have opened something
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const hear = useCallback((data) => {
    // A TV may lead before the previous piano has finished teardown.
    const awaitsGrant = catchUp && canOpenPiano && !canOpenPiano()
      && entriesRef.current.some(entry => entry.topic === data?.topic && entry.overlay === 'piano');
    if (!pausedRef.current && !awaitsGrant) { handleMessage(data); return; }
    const event = data?.event ?? data?.data?.event ?? data?.type ?? null;
    for (const entry of entriesRef.current) {
      if (entry.topic !== data?.topic) continue;
      if (entry.dismissEvent && event === entry.dismissEvent) missed.current = null;
      else if (!entry.onEvent || event === entry.onEvent || (entry.alsoOnEvent && event === entry.alsoOnEvent)) missed.current = { data, at: Date.now(), overlay: entry.overlay };
    }
  }, [handleMessage, catchUp, canOpenPiano]);
  useEffect(() => {
    if (!catchUp) missed.current = null;
    if (paused) return;
    const last = missed.current;
    if (last?.overlay === 'piano' && canOpenPiano && !canOpenPiano()) return;
    missed.current = null;
    if (last && Date.now() - last.at < MISSED_MS) handleMessage(last.data);
  }, [paused, handleMessage, catchUp, canOpenPiano]);

  // Subscribe to all relevant topics (single subscription)
  useWebSocketSubscription(
    topics.length > 0 && (!paused || catchUp) ? topics : null,
    hear,
    [hear]
  );
}
