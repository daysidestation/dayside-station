import React from 'react';
import {
  IconAntenna, IconBluetooth, IconCamera, IconDeviceGamepad2, IconDeviceRemote, IconDeviceTv, IconFingerprint,
  IconHandStop, IconKeyboard, IconMicrophone, IconPlugConnectedX, IconUsb, IconVolume,
} from '@tabler/icons-react';

const icons = {
  receiver: IconAntenna, bluetooth: IconBluetooth, camera: IconCamera, gamepad: IconDeviceGamepad2, remote: IconDeviceRemote,
  tv: IconDeviceTv, fingerprint: IconFingerprint, palm: IconHandStop, keypad: IconKeyboard, microphone: IconMicrophone,
  failed: IconPlugConnectedX, speaker: IconVolume, usb: IconUsb,
};

export function DeviceIcon({ name, size = 24 }) {
  const Icon = Object.hasOwn(icons, name ?? '') ? icons[name] : icons.usb;
  return <Icon size={size} stroke={1.75} aria-hidden="true" />;
}
