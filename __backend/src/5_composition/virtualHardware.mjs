import path from 'node:path';
import { VirtualThermalPrinterAdapter } from '#adapters/hardware/thermal-printer/VirtualThermalPrinterAdapter.mjs';
import { InProcessMqttHub } from '#adapters/virtual-hardware/InProcessMqttHub.mjs';
import { VirtualCameraState } from '#adapters/virtual-hardware/VirtualCameraState.mjs';
import { VirtualSignalGateway } from '#adapters/virtual-hardware/VirtualSignalGateway.mjs';
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import { createAdminVirtualDevicesRouter } from '#api/v1/routers/admin/virtualDevices.mjs';
import { VirtualHardware } from '#apps/virtual-hardware/VirtualHardware.mjs';
import { GYM_KINDS } from '#apps/virtual-hardware/kinds/gym.mjs';
import { KITCHEN_KINDS } from '#apps/virtual-hardware/kinds/kitchen.mjs';
import { PAPER_KINDS } from '#apps/virtual-hardware/kinds/paper.mjs';
import { PIANO_KINDS } from '#apps/virtual-hardware/kinds/piano.mjs';
import { READER_KINDS } from '#apps/virtual-hardware/kinds/readers.mjs';
import { SCREEN_KINDS } from '#apps/virtual-hardware/kinds/screens.mjs';
import { playedScenes } from '#system/utils/demoStart.mjs';
import { isDemoHousehold } from '#system/config/demoHousehold.mjs';

const KINDS = [...GYM_KINDS, ...PAPER_KINDS, ...READER_KINDS, ...KITCHEN_KINDS, ...PIANO_KINDS, ...SCREEN_KINDS];
const refuse = () => ({ refused: 'not_available' });
/** Stands in for the devices of a demo that points at something real. It can only refuse. */
const SWITCHED_OFF = { async look() {}, state: refuse, run: refuse, next: refuse, stop: refuse, setFault: refuse };
/** A setting named like an address holds one, whatever it looks like: `tv`, `mosquitto`, a serial number. */
const ADDRESS_FIELD = /(^|_)(ip|mac|url|uri|host|hostname|server|broker|serial|address|endpoint)$/;
/** Text that is an address, whatever the setting is called: a URL, an IP or MAC address, or a name with a port or a home network's ending. */
const ADDRESS_TEXT = /^[a-z][a-z0-9+.-]*:\/\/|^\[?[0-9a-f]*(:[0-9a-f]*){2,}\]?(:\d+)?$|^\d{1,3}(\.\d{1,3}){3}(:\d+)?$|^(?=[^:]*[a-z])[a-z0-9-]+(\.[a-z0-9-]+)*:\d{1,5}$|\.(local|lan|home|internal)(:\d+)?$/i;

/** Whether an address stays inside this machine. Anything that cannot be read does not. */
export function staysHere(address) {
  let host;
  try { host = new URL(String(address).includes('://') ? address : `tcp://${address}`).hostname; } catch { return false; }
  return host === 'localhost' || host === '[::1]' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

const snakeCase = (key) => key.replaceAll(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

function addressesIn(value, name, field = '') {
  if (typeof value === 'string') return ADDRESS_FIELD.test(snakeCase(field)) || ADDRESS_TEXT.test(value) ? [[name, value]] : [];
  if (!value || typeof value !== 'object') return [];
  // A list belongs to the setting it stands in.
  return Object.entries(value).flatMap(([key, each]) => addressesIn(each, name, Array.isArray(value) ? field : key));
}

/** Every device address an app may act on after a virtual device spoke: [name, address]. */
function targetsOf(configService, householdId) {
  const service = (name) => { const url = configService.resolveServiceUrl(name); return url ? [[name, url]] : []; };
  const { thermal_printers: thermal, laser_printers: laser } = configService.getAllAdapterConfigs() ?? {};
  const devices = configService.getHouseholdDevices(householdId)?.devices ?? {};
  return [
    ...service('mqtt'), ...service('homeassistant'), ...service('playback_hub'),
    ...addressesIn(thermal, 'receipt printer'), ...addressesIn(laser, 'paper printer'),
    ...addressesIn(configService.getHouseholdAppConfig(householdId, 'school')?.printing, 'School\'s printer'),
    ...Object.entries(devices).flatMap(([id, device]) => addressesIn(device, `device ${id}`)),
  ];
}

/**
 * The demo household's virtual devices, or null.
 *
 * Null in every household without the demo's marker: nothing is mounted there.
 * A demo that points at a device outside this machine gets the addresses only,
 * and each of them answers that virtual devices are switched off. Both are asked
 * again before every action, because an administrator can change the settings
 * while the server runs.
 */
export function createVirtualHardware({ dataDir, configService, householdId, eventBus, busListens, nameOf, cards = () => ({}), school = () => null, screens = () => null, scheduler = new NodeApplicationScheduler(), now, logger }) {
  if (!isDemoHousehold(dataDir)) return null;
  const refusal = () => {
    if (!isDemoHousehold(dataDir)) return 'not the demo household';
    // Home Assistant is always a real house, also on this machine.
    const outside = targetsOf(configService, householdId).find(([name, address]) => name === 'homeassistant' || !staysHere(address));
    if (!outside) return null;
    logger.error('virtual_hardware.refused', { target: outside[0], reason: 'it is not on this machine' });
    return outside[0];
  };
  const routerFor = (hardware) => ({ checkAuthority }) => createAdminVirtualDevicesRouter({ hardware, checkAuthority });
  if (refusal()) return { createRouter: routerFor(SWITCHED_OFF), close() {} };

  const hub = new InProcessMqttHub();
  const cameras = new VirtualCameraState({ now });
  const settings = (name) => configService.getHouseholdAppConfig(householdId, name) ?? {};
  const hardware = new VirtualHardware({
    household: () => ({
      fitness: settings('fitness'), mats: settings('pressure-mats'), piano: settings('piano'), scales: settings('scales'), script: settings('virtual-devices'), nameOf, cards: cards() ?? {}, school: school(), screens: screens(),
      devices: configService.getHouseholdDevices(householdId)?.devices ?? {}, people: configService.getAllUserProfiles(),
    }),
    kinds: KINDS, gateway: new VirtualSignalGateway({ eventBus, hub, cameras, screens, busListens, now }), refusal, scheduler, played: playedScenes(dataDir), now, logger,
  });
  return {
    /** What the sensor and selector adapters use in place of a connection to a broker. */
    mqttConnect: hub.connect,
    /** What every app prints its receipts on in place of a printer on the network. */
    receiptPrinter: new VirtualThermalPrinterAdapter({ captureDir: path.join(configService.getHouseholdPath('school/artifacts/captures'), 'thermal') }, { logger }),
    /** What the household's cameras see, in place of asking a camera on the network, and what to draw in their pictures. */
    cameraState: cameras,
    createRouter: routerFor(hardware),
    hardware,
    close: () => hardware.close(),
  };
}
