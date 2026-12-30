// What this page calls itself where a play can go: "This phone" inside the
// phone app, "This browser" on a web page. "This" is only for what the page is
// sure of: a web page knows its browser, not the machine it runs on.
import { IconBrowser, IconDeviceMobile } from '@tabler/icons-react';
import { inPhoneApp } from '@/lib/daysideKiosk.js';

/** `name` as a label, `here` in a sentence. @returns {{ name: string, here: string, Icon: React.ComponentType }} */
export function thisPage() {
  return inPhoneApp()
    ? { name: 'This phone', here: 'on this phone', Icon: IconDeviceMobile }
    : { name: 'This browser', here: 'in this browser', Icon: IconBrowser };
}
