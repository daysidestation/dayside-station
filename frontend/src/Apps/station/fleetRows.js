import { kindOf } from '../../modules/Admin/Household/devicesModel.js';

export const statusLabels = {
  connected: 'Connected',
  asleep: 'Asleep',
  'not-heard': 'Not answering',
  unknown: 'No status reported',
};

export function fleetRows(devices, { query = '', status = 'all' } = {}) {
  const search = query.trim().toLowerCase();
  return devices.map(device => {
    const { state, lastSeenAt, detail } = device.connection ?? {};
    return {
      id: device.id,
      name: device.name || device.id,
      kind: device.type === 'display' ? 'screen' : kindOf(device),
      screenNames: (device.screens ?? []).map(screen => screen?.name?.trim()).filter(Boolean),
      type: device.type,
      status: Object.hasOwn(statusLabels, state) ? state : 'unknown',
      detail: detail?.trim(),
      activity: device.now?.title,
      lastSeenAt,
    };
  }).filter(row => (status === 'all' || row.status === status) &&
    [row.name, ...row.screenNames].some(name => name.toLowerCase().includes(search)))
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}
