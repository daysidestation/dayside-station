/** A made-up station for the tests: two hubs, two receivers, and one of everything else. */
export function station({ revision = 'a.1', fixed = false, badPort = false, spareName } = {}) {
  const good = { presence: 'present', binding: 'open', actions: ['check'], condition: 'ok', lastGoodAt: '2026-12-29T20:00:00.000Z' };
  const yellow = fixed ? { ...good, function: 'scanning', key: 'usb:0fcf:1008', portId: '3-9.3.4', lastPacketAgeMs: 2000 }
    : { presence: 'missing', binding: 'unknown', function: 'unknown', actions: ['check'], condition: 'missing', reason: 'disconnected',
      key: 'usb:0fcf:1008', lastPortId: '3-9.3.4', lastGoodAt: '2026-12-29T20:00:00.000Z' };
  const port = (hub, number, extra) => ({ id: `port-${hub}.${number}`, parent: hub, kind: 'port', port: number, label: 'Port ' + number, state: 'occupied', ...extra });
  const usb = (id, label, extra) => ({ id, parent: id.replace(/\.\d+$/, ''), kind: 'usb', label, state: 'present', ...extra });
  return {
    schema: 'hardware.v1', revision, ageMs: 100,
    roles: [
      { id: 'ant', kind: 'ant-receiver', expected: 2, usable: fixed ? 2 : 1, state: fixed ? 'ready' : 'degraded' },
      ...[['camera', 'video-input'], ['mic', 'audio-input'], ['tv', 'display-output'], ['tvcontrol', 'serial'],
        ['keypad', 'keypad'], ['bluetooth', 'bluetooth'], ['finger', 'fingerprint']].map(([id, kind]) => ({ id, kind, expected: 1, usable: 0, state: 'unknown' })),
    ],
    slots: [
      { id: 'blue', role: 'ant', label: 'Blue receiver', ...good, function: 'scanning', key: 'usb:0fcf:1009', portId: '3-9.2.4', lastPacketAgeMs: 1000, note: 'On the extender' },
      { id: 'yellow', role: 'ant', label: 'Yellow receiver', ...yellow },
      { id: 'camera', role: 'camera', label: 'Webcam', ...good, function: 'unknown', reason: 'frame_status_unknown', portId: '3-9.2.2' },
      { id: 'mic', role: 'mic', label: 'Microphone', ...good, function: 'unmuted', portId: '3-9.3.3' },
      { id: 'tv', role: 'tv', label: 'Gym TV', ...good, function: '1920x1080 60.00 Hz' },
      { id: 'tvcontrol', role: 'tvcontrol', label: 'TV power control', ...good, function: 'unknown', reason: 'reply_unknown', portId: '3-9.2.3' },
      { id: 'keypad', role: 'keypad', label: 'Workout keypad', ...good, function: 'bound', portId: '3-9.3.2' },
      { id: 'bluetooth', role: 'bluetooth', label: 'Bluetooth', ...good, function: 'unknown', reason: 'test_unsupported', portId: '3-10' },
      { id: 'finger', role: 'finger', label: 'Fingerprint reader', ...good, function: 'unknown', reason: 'test_unsupported', portId: '3-4' },
    ],
    topology: [
      { id: 'usb3', kind: 'controller', label: 'Controller', state: 'present' },
      { id: '3-9', parent: 'usb3', kind: 'hub', label: null, ports: 4, state: 'present' },
      { id: '3-9.2', parent: '3-9', kind: 'hub', label: 'Webcam hub', ports: 4, state: 'present' },
      { id: '3-9.3', parent: '3-9', kind: 'hub', label: 'Keypad and mic hub', ports: 4, state: 'present' },
      { id: '4-1.2', parent: 'usb3', kind: 'hub', label: 'Webcam hub', ports: 4, sameHubAs: '3-9.2', state: 'present' },
      usb('3-9.2.2', 'Webcam'), usb('3-9.2.3', 'TV power control'), usb('3-9.2.4', 'Blue receiver'),
      usb('3-9.3.1', spareName === undefined ? 'Palm reader' : spareName, spareName === undefined ? { icon: 'palm' } : {}),
      usb('3-9.3.2', 'Workout keypad'), usb('3-9.3.3', 'Microphone'),
      ...(fixed ? [usb('3-9.3.4', 'Yellow receiver')] : []),
      port('3-9.2', 1, badPort ? { state: 'timeout', condition: 'unidentified' } : { state: 'empty' }),
      port('3-9.2', 2), port('3-9.2', 3), port('3-9.2', 4),
      port('3-9.3', 1), port('3-9.3', 2), port('3-9.3', 3), port('3-9.3', 4, { state: fixed ? 'occupied' : 'empty' }),
    ],
  };
}
