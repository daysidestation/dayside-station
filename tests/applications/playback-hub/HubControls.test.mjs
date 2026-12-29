import { describe, expect, it } from 'vitest';
import { HubControls } from '../../../__app_modules/media/media-library/server/domain/playback-hub/value-objects/HubControls.mjs';

describe('HubControls', () => {
  it('accepts missing controls for existing speaker configurations', () => {
    expect(HubControls.parse(undefined)).toBeNull();
  });

  it('parses a speaker dial mapping with defaults', () => {
    const controls = HubControls.parse({
      mqtt_topic: 'zigbee2mqtt-usb/Toy Room Dial/action',
      default_content: 'plex:595104',
      actions: { toggle: 'toggle', brightness_move_up: 'volume_up' },
    });
    expect(controls.mqttTopic).toBe('zigbee2mqtt-usb/Toy Room Dial/action');
    expect(controls.defaultContent).toBe('plex:595104');
    expect(controls.step).toBe(2);
    expect(controls.repeatMs).toBe(250);
    expect(controls.timeoutMs).toBe(2000);
  });

  it('rejects unknown actions and invalid repeat intervals', () => {
    expect(() => HubControls.parse({ mqtt_topic: 'x', default_content: 'plex:1', actions: { toggle: 'skip' } })).toThrow(/invalid mapping/);
    expect(() => HubControls.parse({ mqtt_topic: 'x', default_content: 'plex:1', actions: { toggle: 'toggle' }, volume: { repeat_ms: 0 } })).toThrow(/positive number/);
  });
});
