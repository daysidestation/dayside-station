import { InProcessMqttHub } from '#adapters/virtual-hardware/InProcessMqttHub.mjs';
import { VirtualSignalGateway } from '#adapters/virtual-hardware/VirtualSignalGateway.mjs';
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import { createAdminVirtualDevicesRouter } from '#api/v1/routers/admin/virtualDevices.mjs';
import { VirtualHardware } from '#apps/virtual-hardware/VirtualHardware.mjs';
import { GYM_KINDS } from '#apps/virtual-hardware/kinds/gym.mjs';
import { KITCHEN_KINDS } from '#apps/virtual-hardware/kinds/kitchen.mjs';
import { PIANO_KINDS } from '#apps/virtual-hardware/kinds/piano.mjs';
import { READER_KINDS } from '#apps/virtual-hardware/kinds/readers.mjs';
import { isDemoHousehold } from '#system/config/demoHousehold.mjs';

const KINDS = [...GYM_KINDS, ...READER_KINDS, ...KITCHEN_KINDS, ...PIANO_KINDS];
const ADDRESS_FIELD = /^(host|ip|address|url)$|_(host|ip|url)$/;

/** Whether an address stays inside this machine. Anything that cannot be read does not. */
export function staysHere(address) {
  let host;
  try { host = new URL(String(address).includes('://') ? address : `tcp://${address}`).hostname; } catch { return false; }
  return host === 'localhost' || host === '[::1]' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

function addressesIn(value, name) {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, each]) => (
    typeof each === 'string' && ADDRESS_FIELD.test(key) ? [[name, each]] : addressesIn(each, name)));
}

/** Every device address an app may act on after a virtual device spoke: [name, address]. */
function targetsOf(configService, householdId) {
  const service = (name) => { const url = configService.resolveServiceUrl(name); return url ? [[name, url]] : []; };
  const { thermal_printers: thermal, laser_printers: laser } = configService.getAllAdapterConfigs() ?? {};
  const devices = configService.getHouseholdDevices(householdId)?.devices ?? {};
  return [
    ...service('mqtt'), ...service('homeassistant'), ...service('playback_hub'),
    ...addressesIn(thermal, 'receipt printer'), ...addressesIn(laser, 'paper printer'),
    ...Object.entries(devices).flatMap(([id, device]) => addressesIn(device, `device ${id}`)),
  ];
}

/**
 * The demo household's virtual devices, or null.
 *
 * Null in every household without the demo's marker, and in a demo that points
 * at a device outside this machine: then nothing is mounted and nothing can be
 * sent. Both are asked again before every action, because an administrator can
 * change the settings while the server runs.
 */
export function createVirtualHardware({ dataDir, configService, householdId, eventBus, busListens, nameOf, cards = () => ({}), scheduler = new NodeApplicationScheduler(), now, logger }) {
  if (!isDemoHousehold(dataDir)) return null;
  const refusal = () => {
    if (!isDemoHousehold(dataDir)) return 'not the demo household';
    const outside = targetsOf(configService, householdId).find(([, address]) => !staysHere(address));
    if (!outside) return null;
    logger.error('virtual_hardware.refused', { target: outside[0], reason: 'it is not on this machine' });
    return outside[0];
  };
  if (refusal()) return null;

  const hub = new InProcessMqttHub();
  const settings = (name) => configService.getHouseholdAppConfig(householdId, name) ?? {};
  const hardware = new VirtualHardware({
    household: () => ({
      fitness: settings('fitness'), mats: settings('pressure-mats'), piano: settings('piano'), scales: settings('scales'), script: settings('virtual-devices'), nameOf, cards: cards() ?? {},
      devices: configService.getHouseholdDevices(householdId)?.devices ?? {}, people: configService.getAllUserProfiles(),
    }),
    kinds: KINDS, gateway: new VirtualSignalGateway({ eventBus, hub, busListens, now }), refusal, scheduler, now, logger,
  });
  return {
    /** What the sensor and selector adapters use in place of a connection to a broker. */
    mqttConnect: hub.connect,
    createRouter: ({ checkAuthority }) => createAdminVirtualDevicesRouter({ hardware, checkAuthority }),
    hardware,
    close: () => hardware.close(),
  };
}
