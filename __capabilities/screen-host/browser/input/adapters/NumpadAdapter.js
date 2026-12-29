import { KEY_MAP } from './KeyboardAdapter.js';
import { emitInput } from '../../station/inputTrace.js';
// frontend/src/screen-framework/input/adapters/NumpadAdapter.js
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { translateAction, translateSecondary } from '../actionMap.js';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'NumpadAdapter' });
  return _logger;
}

export class NumpadAdapter {
  constructor(actionBus, { keyboardId, fetchFn } = {}) {
    this.actionBus = actionBus;
    this.keyboardId = keyboardId;
    this.fetchFn = fetchFn || DaysideAPI;
    this.keymap = null;
    this.handler = null;
  }

  async attach({ acceptKey, signal, navigation } = {}) {
    if (this.keyboardId) {
      try {
        this.keymap = await this.fetchFn(`/api/v1/home/keyboard/${this.keyboardId}`);
      } catch {
        logger().warn('numpad.keymap-fetch-failed', {});
        this.keymap = {};
      }
    }

    if (signal?.aborted) {
      this.keymap = null;
      return;
    }

    logger().info('numpad.attach', { keymapSize: this.keymap ? Object.keys(this.keymap).length : 0, healthy: this.isHealthy() });

    this.handler = (event) => {
      if (acceptKey && !acceptKey(event)) return;
      const unmapped = () => emitInput(this.actionBus, navigation ?? 'numpad',
        navigation && KEY_MAP[event.key], event.repeat);
      // Try event.key first ("4"), then last char of event.code ("Digit4" → "4")
      const entry = this.keymap?.[event.key]
        || this.keymap?.[event.code?.replace(/^(Digit|Numpad)/, '')]
        || null;
      if (!entry) return unmapped();

      const result = translateAction(entry.function, entry.params);
      if (result) {
        // Attach parsed secondary to playback actions for idle fallback
        if (entry.secondary && result.action === 'media:playback') {
          const sec = translateSecondary(entry.secondary);
          if (sec) result.payload.secondary = sec;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        emitInput(this.actionBus, 'numpad', result, event.repeat);
        return;
      }

      if (entry.secondary) {
        const fallback = translateSecondary(entry.secondary);
        if (fallback) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return emitInput(this.actionBus, 'numpad', fallback, event.repeat);
        }
      }
      unmapped();
    };
    window.addEventListener('keydown', this.handler);
  }

  destroy() {
    if (this.handler) {
      window.removeEventListener('keydown', this.handler);
      this.handler = null;
    }
    this.keymap = null;
    logger().debug('numpad.destroy', {});
  }

  /**
   * True if the adapter is actually capable of handling input —
   * keymap loaded AND non-empty. A successful attach() with a failed
   * or empty keymap fetch reports false so callers can keep fallback
   * paths (e.g. failsafe reload key) armed.
   */
  isHealthy() {
    return !!this.keymap && Object.keys(this.keymap).length > 0;
  }
}
