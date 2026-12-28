import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'KeyboardAdapter' });
  return _logger;
}

const KEY_MAP = {
  ArrowUp:    { action: 'navigate', payload: { direction: 'up' } },
  ArrowDown:  { action: 'navigate', payload: { direction: 'down' } },
  ArrowLeft:  { action: 'navigate', payload: { direction: 'left' } },
  ArrowRight: { action: 'navigate', payload: { direction: 'right' } },
  Enter:      { action: 'select',   payload: {} },
  Escape:     { action: 'escape',   payload: {} },
  Home:       { action: 'home',     payload: {} },
};

// Home in a text field moves the caret; it must not also unwind the screen.
export function isEditableTarget(target) {
  if (!target || typeof target !== 'object') return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export class KeyboardAdapter {
  constructor(actionBus) {
    this.actionBus = actionBus;
    this.handler = null;
  }

  attach({ acceptKey } = {}) {
    logger().info('keyboard.attach', {});
    this.handler = (event) => {
      if (acceptKey && !acceptKey(event)) return;
      if (event.__gamepadSynthetic) return;
      const mapped = KEY_MAP[event.key];
      if (mapped && mapped.action === 'home' && isEditableTarget(event.target)) return;
      if (mapped) {
        logger().debug('keyboard.key', { key: event.key, action: mapped.action });
        this.actionBus.emit(mapped.action, mapped.payload);
      } else {
        logger().debug('keyboard.unmapped', { key: event.key });
      }
    };
    window.addEventListener('keydown', this.handler);
  }

  destroy() {
    if (this.handler) {
      window.removeEventListener('keydown', this.handler);
      this.handler = null;
    }
    logger().debug('keyboard.destroy', {});
  }
}
