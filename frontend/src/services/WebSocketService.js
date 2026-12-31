/**
 * WebSocketService - Centralized WebSocket connection manager
 * 
 * Provides a singleton WebSocket connection with topic-based subscriptions.
 * All apps (OfficeApp, FitnessApp, TVApp) should use this service instead of
 * maintaining their own WebSocket connections.
 * 
 * @example
 * // Subscribe to specific topics
 * const unsubscribe = wsService.subscribe(['fitness', 'vibration'], (data) => {
 *   handleMessage(data);
 * });
 * 
 * // Match the exact wire topic. Predicate filters request all topics.
 * const stop = wsService.subscribeTopic('playback_state', handlePlayback);
 * 
 * // Cleanup on unmount
 * useEffect(() => unsubscribe, []);
 */
import { reloadPage } from '../lib/reloadGuard.js';
import { createClipQueueWire } from '@shared-contracts/media/clipQueueWire.mjs';
import getLogger from '../lib/logging/Logger.js';
import { subscribeToken } from '../lib/auth.js';
import { stationSocket } from '../lib/stationAddress.js';
import { HOMELINE_CALL_TOPIC_PREFIX } from '@shared-contracts/media/topics.mjs';

// Adaptive throttling: progressive delays that never give up
// Tiers: 1s, 2s, 4s, 8s, 15s, 30s, 1min, 5min, 15min, 1hr (terminal)
const RECONNECT_DELAYS = [
  1000,      // Tier 0: 1 second (initial fast retry)
  2000,      // Tier 1: 2 seconds
  4000,      // Tier 2: 4 seconds
  8000,      // Tier 3: 8 seconds
  15000,     // Tier 4: 15 seconds
  30000,     // Tier 5: 30 seconds
  60000,     // Tier 6: 1 minute (enters degraded mode)
  300000,    // Tier 7: 5 minutes
  900000,    // Tier 8: 15 minutes
  3600000    // Tier 9: 1 hour (terminal - stays here)
];

const DEGRADED_MODE_TIER = 6; // 1 minute mark
const AUTO_RELOAD_DELAY = 180000; // 3 minutes in degraded mode → hard reload

class WebSocketService {
  constructor() {
    this.logger = getLogger().child({ component: 'WebSocketService' });
    this.ws = null;
    this.subscribers = new Map(); // key -> { filter, callback, localOnly }
    this._syncedTopics = new Set();
    this.connected = false;
    this.connecting = false;
    this.reconnectTier = 0; // Current reconnection tier (0-9)
    this.degradedMode = false; // True when tier >= DEGRADED_MODE_TIER
    this.reconnectTimeout = null;
    this._recoveryOwners = new Map();
    this._ordinaryReconnectPending = false;
    this.messageQueue = []; // Buffer messages during disconnect
    this.statusListeners = new Set(); // Connection status observers
    this.authorizedTopics = new Map(); // topic -> call authorization (memory only)
    this._subscriberIdCounter = 0;
  }

  /**
   * Get the WebSocket URL based on current environment
   * In dev mode with Vite, use same origin (Vite will proxy /ws to backend)
   * In production, frontend and backend are same origin
   */
  _getWsUrl() {
    return stationSocket();
  }

  /**
   * Connect to the WebSocket server
   */
  connect() {
    if (this.ws?.readyState === WebSocket.CONNECTING || this.ws?.readyState === WebSocket.OPEN) {
      return;
    }

    this.connecting = true;
    this._notifyStatusListeners();

    const wsUrl = this._getWsUrl();
    this.logger.info('websocket.connecting', { url: wsUrl });

    try {
      this.ws = new WebSocket(wsUrl);
    } catch (error) {
      // A browser can refuse the connection synchronously, even after a valid sign-in.
      this.connecting = false;
      this.connected = false;
      this.logger.info('websocket.error', { reason: error.name, reconnectTier: this.reconnectTier });
      this._notifyStatusListeners();
      this._scheduleReconnect();
      return;
    }

    this.ws.onopen = () => {
      this.logger.info('websocket.connected');
      this.connected = true;
      this.connecting = false;
      this.reconnectTier = 0; // Reset tier on successful connection
      this.degradedMode = false;
      this._lastMessageAt = Date.now();
      this._clearAutoReloadTimer();
      this._startStaleCheck();
      this._syncedTopics.clear();
      this._reauthorizeTopics();
      this._notifyStatusListeners();
      this._syncSubscriptions(); // Inform backend of our interests
      this._flushMessageQueue();
    };

    const clipWire = this.clipWire = createClipQueueWire();
    this.ws.onmessage = (event) => {
      this._lastMessageAt = Date.now();
      try {
        const data = clipWire.read(JSON.parse(event.data));
        if (data) this._dispatch(data);
      } catch (e) {
        // Ignore non-JSON messages
      }
    };

    this.ws.onclose = (event) => {
      this.logger.info('websocket.disconnected', { code: event.code });
      this.connected = false;
      this.connecting = false;
      this.ws = null;
      this._stopStaleCheck();
      this._notifyStatusListeners();
      this._scheduleReconnect();
    };

    this.ws.onerror = (error) => {
      // Info: a backend restart is expected, and these heal on reconnect
      // (99.7% of 2,736 a week). A socket that stays down is
      // `websocket.degraded-mode`, which is the alarm.
      this.logger.info('websocket.error', { reason: error?.message || 'socket_error', reconnectTier: this.reconnectTier });
      this.connected = false;
      this.connecting = false;
      this._notifyStatusListeners();
    };
  }

  /**
   * Disconnect and cleanup
   */
  disconnect() {
    this._recoveryOwners.clear();
    this._ordinaryReconnectPending = false;
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    this.reconnectTier = 0;
    this.degradedMode = false;
    this._clearAutoReloadTimer();
    this._detachSocket();
  }

  _detachSocket() {
    // A late close from this socket must not clear its replacement.
    const old = this.ws;
    this.ws = null;
    this.connected = false;
    this.connecting = false;
    this._stopStaleCheck();
    if (old) {
      old.onopen = old.onmessage = old.onclose = old.onerror = null;
      old.close();
    }
    this._notifyStatusListeners();
  }

  /** The server reads the session cookie only when the connection opens. */
  sessionChanged() {
    const active = this.ws || this.reconnectTimeout;
    // Never send a previous caller's queued work or call credentials as the new one.
    this.messageQueue.length = 0;
    for (const [id, { filter }] of this.subscribers) {
      if (this.authorizedTopics.has(filter)) this.subscribers.delete(id);
    }
    this.authorizedTopics.clear();
    if (!active) return;
    this.logger.info('websocket.session-changed');
    this.disconnect();
    this.connect();
  }

  /** Reassert every consumer's desired topics, including authorized call topics. */
  refreshSubscriptions() {
    this._syncSubscriptions({ reassert: true });
  }

  /** Join the singleton reconnect scheduler. Releasing cancels only this owner. */
  requestRecovery({ owner, reason }) {
    if (!owner) throw new Error('Recovery owner is required');
    if (this._recoveryOwners.has(owner)) return this._recoveryOwners.get(owner);
    const release = () => {
      if (this._recoveryOwners.get(owner) !== release) return;
      this._recoveryOwners.delete(owner);
      if (!this._recoveryOwners.size && !this._ordinaryReconnectPending && this.reconnectTimeout) {
        clearTimeout(this.reconnectTimeout);
        this.reconnectTimeout = null;
      }
    };
    this._recoveryOwners.set(owner, release);
    this.logger.info('websocket.recovery-requested', { owner, reason });
    this._scheduleReconnect({ recovery: true });
    return release;
  }

  _scheduleReconnect({ recovery = false } = {}) {
    if (!recovery) this._ordinaryReconnectPending = true;
    if (this.reconnectTimeout) return;
    const delay = RECONNECT_DELAYS[Math.min(this.reconnectTier, RECONNECT_DELAYS.length - 1)];
    const wasDegraded = this.degradedMode;
    this.degradedMode = this.reconnectTier >= DEGRADED_MODE_TIER;
    
    // Notify subscribers when entering or exiting degraded mode
    if (this.degradedMode !== wasDegraded) {
      this.logger[this.degradedMode ? 'error' : 'info']('websocket.degraded-mode', { enabled: this.degradedMode, reconnectTier: this.reconnectTier });
      this._notifyStatusListeners();

      if (this.degradedMode) {
        this._startAutoReloadTimer();
      }
    }
    
    const tierLabel = this.reconnectTier < RECONNECT_DELAYS.length ? `tier ${this.reconnectTier}` : 'terminal';
    const delayLabel = delay >= 3600000 ? `${delay / 3600000}hr` : delay >= 60000 ? `${delay / 60000}min` : `${delay / 1000}s`;
    this.logger.info('websocket.reconnect-scheduled', { delayMs: delay, delayLabel, tierLabel });

    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      const requested = this._recoveryOwners.size > 0;
      this._recoveryOwners.clear();
      this._ordinaryReconnectPending = false;
      if (requested && this.ws) this._detachSocket();
      this.reconnectTier++;
      this.connect();
    }, delay);
  }

  /**
   * Start periodic check for stale connections.
   * Backend pings every 30s, so if we haven't received anything in 45s
   * the connection is dead — force-close to trigger reconnect.
   */
  _startStaleCheck() {
    this._stopStaleCheck();
    this._staleCheckInterval = setInterval(() => {
      if (this._lastMessageAt && Date.now() - this._lastMessageAt > 45000) {
        this.logger.warn('websocket.connection-stale', { staleMs: 45_000 });
        this.ws?.close();
      }
    }, 15000);
  }

  _stopStaleCheck() {
    if (this._staleCheckInterval) {
      clearInterval(this._staleCheckInterval);
      this._staleCheckInterval = null;
    }
  }

  /**
   * Hold off the degraded-mode page reload while something on the page would be
   * destroyed by it — live local playback (media spec C9.4), or a call in
   * progress. Returns a RELEASE function; the reload comes back when every
   * holder has let go.
   *
   * REF-COUNTED, and that is the whole point. This was a bare
   * `setAutoReloadEnabled(boolean)` on a service that is a singleton for the
   * whole tab, so one caller's "not right now" was everyone's "never again".
   * `useCallSignaling` disabled it on authorize-ack and had no matching
   * re-enable, which meant a kiosk that had taken ONE Home Line call spent the
   * rest of its uptime — days, on the Portal — with its only self-repair
   * switched off. The next dropped socket then climbed to the 5-minute,
   * 15-minute and hourly tiers with nothing left to rescue it, which is the
   * "broken state it can't recover from" this fix exists to end. A release
   * function cannot be forgotten the way a matching setter call can.
   *
   * Releasing twice is a no-op, so a cleanup that runs on both unmount and an
   * error path cannot drive the count negative and re-arm a reload underneath
   * a holder that is still live.
   */
  suppressAutoReload(reason = 'unspecified') {
    this._autoReloadSuppressors = (this._autoReloadSuppressors ?? 0) + 1;
    this.logger.info('websocket.auto-reload-suppressed', { reason, holders: this._autoReloadSuppressors });
    this._applyAutoReloadPolicy();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this._autoReloadSuppressors = Math.max(0, (this._autoReloadSuppressors ?? 1) - 1);
      this.logger.info('websocket.auto-reload-released', { reason, holders: this._autoReloadSuppressors });
      this._applyAutoReloadPolicy();
    };
  }

  get autoReloadSuppressed() { return (this._autoReloadSuppressors ?? 0) > 0; }

  _applyAutoReloadPolicy() {
    if (this.autoReloadSuppressed) this._clearAutoReloadTimer();
    else if (this.degradedMode && !this._autoReloadTimeout) this._startAutoReloadTimer();
  }

  /**
   * Auto-reload the page after sustained degraded mode.
   * On a kiosk, a fresh page load is better than waiting an hour to reconnect.
   */
  _startAutoReloadTimer() {
    if (this.autoReloadSuppressed) {
      // SAY SO. A kiosk sitting in degraded mode with its self-repair held off
      // is indistinguishable, from the outside, from one that is simply broken.
      this.logger.warn('websocket.auto-reload-withheld', {
        holders: this._autoReloadSuppressors, reconnectTier: this.reconnectTier,
      });
      return;
    }
    this._clearAutoReloadTimer();
    this.logger.warn('websocket.auto-reload-scheduled', { delayMs: AUTO_RELOAD_DELAY });
    this._autoReloadTimeout = setTimeout(() => {
      this.logger.error('websocket.auto-reload', { delayMs: AUTO_RELOAD_DELAY });
      void reloadPage();
    }, AUTO_RELOAD_DELAY);
  }

  _clearAutoReloadTimer() {
    if (this._autoReloadTimeout) {
      clearTimeout(this._autoReloadTimeout);
      this._autoReloadTimeout = null;
    }
  }

  /**
   * Flush queued messages after reconnection
   */
  _flushMessageQueue() {
    while (this.messageQueue.length > 0) {
      const message = this.messageQueue.shift();
      this._sendRaw(message);
    }
  }

  /**
   * Send a raw message string
   */
  _sendRaw(message) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(message);
      return true;
    }
    return false;
  }

  /**
   * Synchronize current subscriptions with the backend
   */
  _syncSubscriptions({ reassert = false } = {}) {
    if (!this.connected || this.ws?.readyState !== WebSocket.OPEN) return;

    const topics = new Set();
    let needsWildcard = false;

    for (const { filter, localOnly } of this.subscribers.values()) {
      if (localOnly) continue;
      if (typeof filter === 'string') {
        topics.add(filter);
      } else if (Array.isArray(filter)) {
        filter.forEach(t => topics.add(t));
      } else if (filter === null || filter === undefined) {
        needsWildcard = true;
      } else if (typeof filter === 'function') {
        // Predicates run here after delivery, so the server must send every topic.
        needsWildcard = true;
      }
    }

    // The station drops a call topic asked for before its credential, without a word, and a synced topic is not
    // asked for again. Such a listener waits here for subscribeAuthorized.
    for (const topic of topics) {
      if (topic.startsWith(HOMELINE_CALL_TOPIC_PREFIX) && !this.authorizedTopics.has(topic)) topics.delete(topic);
    }

    if (needsWildcard) {
      topics.add('*');
    }

    // Subscribe is additive on the server. Retire interests when their last owner leaves.
    const removed = [...this._syncedTopics].filter(topic => !topics.has(topic)).sort();
    if (removed.length && this.sendEphemeral({ type: 'bus_command', action: 'unsubscribe', topics: removed })) {
      for (const topic of removed) this._syncedTopics.delete(topic);
      this.logger.debug('websocket.subscriptions-released', { topics: removed });
    }
    const added = [...topics].filter(topic => reassert || !this._syncedTopics.has(topic)).sort();
    if (added.length && this.sendEphemeral({ type: 'bus_command', action: 'subscribe', topics: added })) {
      for (const topic of added) this._syncedTopics.add(topic);
      this.logger.debug('websocket.subscriptions-synced', { topics: added });
    }
  }

  /**
   * Send data through the WebSocket
   * @param {object|string} data - Data to send (will be JSON stringified if object)
   */
  send(data, { ephemeral = false } = {}) {
    // Never put a connection-local reference in the offline buffer.
    const outgoing = this.connected && this.ws?.readyState === WebSocket.OPEN && this.clipWire
      ? this.clipWire.send(data) : data;
    const message = typeof outgoing === 'string' ? outgoing : JSON.stringify(outgoing);

    if (this.connected && this.ws?.readyState === WebSocket.OPEN) {
      return this._sendRaw(message);
    } else if (!ephemeral) {
      // Queue for later delivery
      this.messageQueue.push(message);
    }
    return false;
  }

  sendEphemeral(data) {
    return this.send(data, { ephemeral: true });
  }

  _reauthorizeTopics() {
    for (const [topic, auth] of this.authorizedTopics) {
      this.sendEphemeral({ type: 'homeline-authorize', topic, ...auth });
    }
  }

  subscribeAuthorized({ topic, credential, role, peerId }, callback) {
    this.authorizedTopics.set(topic, { credential, role, peerId });
    if (this.connected) this.sendEphemeral({ type: 'homeline-authorize', topic, credential, role, peerId });
    const unsubscribe = this.subscribe(topic, callback);
    return () => {
      unsubscribe();
      this.authorizedTopics.delete(topic);
    };
  }

  /**
   * Subscribe to WebSocket messages
   * 
   * @param {string|string[]|function} filter - Filter for messages:
   *   - string: Match messages where topic or type equals the string
   *   - string[]: Match messages where topic or type is in the array
   *   - function: Predicate function (data) => boolean
   * @param {function} callback - Called with matching messages
   * @returns {function} Unsubscribe function
   */
  subscribe(filter, callback, { localOnly = false } = {}) {
    // Generate a unique key for this subscription
    const id = ++this._subscriberIdCounter;
    const key = `sub_${id}`;

    this.subscribers.set(key, { filter, callback, localOnly });

    // Inform backend of new subscription interests
    this._syncSubscriptions();

    // Auto-connect on first subscription
    if (this.subscribers.size === 1 && !this.connected && !this.connecting) {
      this.connect();
    }

    // Return unsubscribe function
    return () => {
      this.subscribers.delete(key);
      this._syncSubscriptions(); // Update backend after unsubscription
    };
  }

  /** Direct protocol replies have a type and no topic. They need no bus subscription. */
  subscribeLocalType(type, callback) {
    if (typeof type !== 'string' || !type.trim()) return () => {};
    return this.subscribe(message => message?.type === type && message.topic == null, callback, { localOnly: true });
  }

  /** Subscribe to one actual topic, even when an envelope's type has the same name. */
  subscribeTopic(topic, callback) {
    if (typeof topic !== 'string' || !topic.trim() || topic === '*') return () => {};
    if (topic.startsWith(HOMELINE_CALL_TOPIC_PREFIX)) return () => {};
    return this.subscribe(topic, message => {
      if (message?.topic === topic) callback(message);
    });
  }

  /**
   * Dispatch a message to all matching subscribers
   */
  _dispatch(data) {
    for (const [, { filter, callback }] of this.subscribers) {
      let matches = false;

      if (typeof filter === 'function') {
        // Predicate function
        try {
          matches = filter(data);
        } catch (e) {
          this.logger.error('websocket.filter-error', { reason: e.message });
          matches = false;
        }
      } else if (Array.isArray(filter)) {
        // Array of topics/types
        matches = filter.includes(data.topic) || filter.includes(data.type);
      } else if (typeof filter === 'string') {
        // Single topic/type
        matches = data.topic === filter || data.type === filter;
      } else if (filter === null || filter === undefined) {
        // Wildcard - receive all messages
        matches = true;
      }

      if (matches) {
        try {
          callback(data);
        } catch (err) {
          this.logger.error('websocket.subscriber-error', { reason: err.message });
        }
      }
    }
  }

  /**
   * Subscribe to connection status changes
   * @param {function} listener - Called with { connected, connecting }
   * @returns {function} Unsubscribe function
   */
  onStatusChange(listener) {
    this.statusListeners.add(listener);

    // Immediately notify with current status
    listener({ connected: this.connected, connecting: this.connecting });

    return () => {
      this.statusListeners.delete(listener);
    };
  }

  /**
   * Notify all status listeners of a change
   */
  _notifyStatusListeners() {
    const status = { 
      connected: this.connected, 
      connecting: this.connecting,
      degraded: this.degradedMode,
      reconnectTier: this.reconnectTier
    };
    for (const listener of this.statusListeners) {
      try {
        listener(status);
      } catch (e) {
        this.logger.error('websocket.status-listener-error', { reason: e.message });
      }
    }
  }

  /**
   * Get current connection status
   */
  getStatus() {
    return {
      connected: this.connected,
      connecting: this.connecting,
      degraded: this.degradedMode,
      reconnectTier: this.reconnectTier,
      subscriberCount: this.subscribers.size,
      queuedMessages: this.messageQueue.length
    };
  }
}

// Singleton instance
export const wsService = new WebSocketService();

// Expose for watchdog health checks via DevTools Protocol
if (typeof window !== 'undefined') {
  window.__wsService = wsService;
  const unsubscribe = subscribeToken(() => wsService.sessionChanged());
  import.meta.hot?.dispose(unsubscribe);
}

// Also export the class for testing
export { WebSocketService };

export default wsService;
