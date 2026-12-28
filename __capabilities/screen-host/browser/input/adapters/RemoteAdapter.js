// frontend/src/screen-framework/input/adapters/RemoteAdapter.js
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { translateAction, translateSecondary } from '../actionMap.js';
import { isEditableTarget } from './KeyboardAdapter.js';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'RemoteAdapter' });
  return _logger;
}

const NAV_KEYS = {
  ArrowUp:    { action: 'navigate', payload: { direction: 'up' } },
  ArrowDown:  { action: 'navigate', payload: { direction: 'down' } },
  ArrowLeft:  { action: 'navigate', payload: { direction: 'left' } },
  ArrowRight: { action: 'navigate', payload: { direction: 'right' } },
  Enter:      { action: 'select',   payload: {} },
  Escape:     { action: 'escape',   payload: {} },
  Home:       { action: 'home',     payload: {} },
};

export class RemoteAdapter {
  constructor(actionBus, { keyboardId, fetchFn } = {}) {
    this.actionBus = actionBus;
    this.keyboardId = keyboardId;
    this.fetchFn = fetchFn || DaysideAPI;
    this.keymap = null;
    this.handler = null;
  }

  async attach({ acceptKey, signal } = {}) {
    if (this.keyboardId) {
      try {
        this.keymap = await this.fetchFn(`/api/v1/home/keyboard/${this.keyboardId}`);
      } catch (err) {
        logger().warn('remote.keymap-fetch-failed', { keyboardId: this.keyboardId, error: err.message });
        this.keymap = {};
      }
    }

    if (signal?.aborted) {
      this.keymap = null;
      return;
    }

    logger().info('remote.attach', { keyboardId: this.keyboardId, keymapSize: this.keymap ? Object.keys(this.keymap).length : 0 });

    this.handler = (event) => {
      if (acceptKey && !acceptKey(event)) return;
      // Keymap entries take priority
      if (this.keymap) {
        const entry = this.keymap[event.key];
        if (entry) {
          const result = translateAction(entry.function, entry.params);
          if (result) {
            logger().debug('remote.key', { key: event.key, action: result.action, source: 'keymap' });
            this.actionBus.emit(result.action, result.payload);
            return;
          }
          if (entry.secondary) {
            const fallback = translateSecondary(entry.secondary);
            if (fallback) {
              logger().debug('remote.key', { key: event.key, action: fallback.action, source: 'secondary' });
              this.actionBus.emit(fallback.action, fallback.payload);
              return;
            }
          }
        }
      }

      // Fall through to built-in navigation keys
      const nav = NAV_KEYS[event.key];
      if (nav && nav.action === 'home' && isEditableTarget(event.target)) return;
      if (nav) {
        logger().debug('remote.key', { key: event.key, action: nav.action, source: 'nav' });
        this.actionBus.emit(nav.action, nav.payload);
      }
    };
    window.addEventListener('keydown', this.handler);
  }

  destroy() {
    if (this.handler) {
      window.removeEventListener('keydown', this.handler);
      this.handler = null;
    }
    this.keymap = null;
    logger().debug('remote.destroy', {});
  }

  /**
   * True once the handler is wired — RemoteAdapter's built-in nav keys
   * (arrows / Enter / Escape) work regardless of whether the keymap
   * fetch succeeded, so an attached adapter is always usable.
   */
  isHealthy() {
    return !!this.handler;
  }
}
