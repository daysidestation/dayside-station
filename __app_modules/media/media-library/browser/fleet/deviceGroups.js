// The Devices page's groups, by what a person would walk up to. A device keeps its place whatever it is doing: its group
// and its place in the group come from what it is and what it is called, never from its state.
import { deviceKind } from '../cast/castCopy.js';
import { deviceGlyph, deviceLabel } from './deviceDisplay.js';
import { thisPage } from './thisPage.js';

const KIND_ORDER = ['tv', 'desktop', 'tablet', 'phone', 'speaker', 'browser'];
const rank = (device) => {
  const at = KIND_ORDER.indexOf(deviceKind(device) === 'phone' ? 'phone' : deviceGlyph(device));
  return at < 0 ? KIND_ORDER.length : at;
};

function groupOf(device) {
  if (device.isLocal) return 'here';
  if (deviceKind(device) === 'phone' || deviceGlyph(device) === 'browser') return 'others';
  return deviceGlyph(device) === 'speaker' ? 'speakers' : 'screens';
}

/** `devices` as [{ key, title, devices }], without the groups that have none. */
export function groupDevices(devices) {
  const titles = {
    screens: 'TVs, tablets and computers', speakers: 'Speakers and headphones',
    here: thisPage().name, others: 'Other phones and browsers',
  };
  return Object.entries(titles)
    .map(([key, title]) => ({
      key, title,
      devices: devices.filter((device) => groupOf(device) === key)
        .sort((a, b) => rank(a) - rank(b) || deviceLabel(a).localeCompare(deviceLabel(b)) || String(a.id).localeCompare(String(b.id))),
    }))
    .filter((group) => group.devices.length > 0);
}
