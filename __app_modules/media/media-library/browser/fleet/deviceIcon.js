// The icon for a device's kind, the same one in every list of screens.
import { IconBrowser, IconDeviceDesktop, IconDeviceMobile, IconDeviceTablet, IconDeviceTv, IconSpeakerphone } from '@tabler/icons-react';
import { deviceGlyph } from './deviceDisplay.js';

const GLYPHS = {
  tv: IconDeviceTv,
  desktop: IconDeviceDesktop,
  tablet: IconDeviceTablet,
  speaker: IconSpeakerphone,
  browser: IconBrowser,
  phone: IconDeviceMobile,
};

export const deviceRowIcon = (device) => GLYPHS[deviceGlyph(device)] ?? IconDeviceDesktop;
