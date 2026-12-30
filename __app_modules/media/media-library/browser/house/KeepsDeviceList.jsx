// house/KeepsDeviceList.jsx
// The house's devices beside what a phone keeps, on a wide window: the same
// rooms in the same order as the Devices page (shell/FleetView.jsx's
// fleetRooms), read from the fleet the app already holds. The phone being
// shown is marked; another phone opens its own keeps in this pane; any other
// device opens its Remote, as its name does on Devices. Read-only: no
// transport, no magnifier, no state it would have to keep true.
import React, { useContext } from 'react';
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { deviceName } from "../fleet/deviceDisplay.js";
import { DeviceIcon } from "../fleet/DeviceIcon.jsx";
import { deviceKind } from "../cast/castCopy.js";
import { fleetRooms } from "../shell/FleetView.jsx";
import { useNav } from "../shell/NavProvider.jsx";
import { PlainButton } from "../shared/PlainButton.jsx";

/** The fleet's devices by room, or null where there is no fleet to read (or it holds nothing yet). */
export function useKeepsDevices() {
  const devices = useContext(FleetContext)?.devices;
  return devices?.length ? devices : null;
}

export function KeepsDeviceList({ devices, deviceId, children = null }) {
  const { push, replace } = useNav();
  const rooms = fleetRooms(devices.slice());
  const open = (device) => {
    if (deviceKind(device) !== 'phone') push('peek', { deviceId: device.sourceId ?? device.id });
    else if (replace) replace('phone-keeps', { deviceId: device.id });
    else push('phone-keeps', { deviceId: device.id });
  };
  return (
    <nav className="keeps-devices" aria-label="Devices" data-testid="phone-keeps-devices">
      {children}
      {rooms.map(({ room, devices: list }) => (
        <section className="keeps-room" key={room}>
          <h2 className="keeps-room-name">{room}</h2>
          <ul className="keeps-items">
            {list.map((device) => {
              const name = deviceName(device, device.id);
              const phone = deviceKind(device) === 'phone';
              return (
                <li key={device.id}>
                  {device.id === deviceId ? (
                    <span className="keeps-device" aria-current="page" data-testid={`phone-keeps-device-${device.id}`}>
                      <DeviceIcon device={device} size={18} /><span>{name}</span>
                    </span>
                  ) : (
                    <PlainButton className="keeps-device" data-testid={`phone-keeps-device-${device.id}`}
                      title={phone ? `What is on ${name}` : `Open the remote for ${name}`} onClick={() => open(device)}>
                      <DeviceIcon device={device} size={18} /><span>{name}</span>
                    </PlainButton>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </nav>
  );
}

export default KeepsDeviceList;
