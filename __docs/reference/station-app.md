# Dayside Station

Open `/` or choose **Explore Dayside Station** in Admin → Household → App setup. A new household still starts in setup. When the first administrator needs a password, Station sends them to Admin to finish enrollment. Home stays at `/home`. Existing deep links and paired screen sessions keep their own entry points.

## Open an app

**Web Apps** lists the browser apps available to this session. **Screen Apps** includes experiences that can start without an extra parameter. To try a screen without connecting a TV, select **Open a screen in this browser**. The browser opens `/screen` using the ad-hoc screen configuration. Use Back to return to Station.

Click or tap the Dayside name in a shared header to open or close the app switcher. With the keyboard, focus the name and press Enter or Space. Tab to a destination and press Enter. Escape closes the switcher and restores focus. Choose **Station** to return to the directory.

After you choose an app with a mouse, the Dayside name stays in place so you can reopen the switcher. Move the pointer outside the name and menu area to let it settle into the new header.

Select the highlighted app or double-click the Dayside name to return to the current app’s home. Opening the switcher leaves drafts alone. Both ways home use the app’s normal navigation checks, so you can cancel if prompted and keep editing.

The switcher and the directory share the same app catalog and access checks. Only the switcher includes Station itself. Disabled pages and apps requiring further verification stay out of the switcher. Each destination checks access when opened.

## Sign in on Station

While signed out, you can browse the public directory and try a screen. Select **Sign in** to open the station’s sign-in form. Choose **Cancel** to return to the directory. After sign-in, Station checks the session again and shows your household name when available. Members see their available apps. Only identified administrators can see household setup and server details.

If Station cannot verify access, select **Retry**. While the check is pending or access is denied, Station hides the previous household and its restricted links. A local browser address alone never enables those links.

## Continue household setup

**Your Household** is available to an identified administrator. It links to Members, Screens and Integrations in Admin. **Getting Started** appears when a successful check finds no members or screens, unfinished app setup, or a pending restart. An unavailable service offers a retry. A failed read never counts as zero.

Station checks the current session before requesting household details. Switching accounts or households clears the previous details while access is checked again.

## Check the server

Administrators with Devices enabled and fleet read access can see **Server** below the household. The hostname is the address you opened in this browser. The snapshot shows when the server answered. Select **Refresh** for a new reading or **Retry** after a failed request. Station does not poll or save snapshots.

Open **Technical details** for the operating system, CPU, load averages over 1, 5 and 15 minutes, storage, network and app details. Load estimates how many tasks are running or waiting for resources. Machine uptime can continue across app restarts. App uptime and resident memory (RSS) cover only the Node.js process. The build is the short commit from baked metadata. Environment is limited to production, development or test.

Runtime detection uses the Docker marker. The root filesystem and up to four IPv4 addresses reflect what the app can see. In a container these may differ from the host. Linux network totals count bytes received and sent across visible interfaces, excluding loopback, since each interface started. Container RAM and CPU quota come from visible cgroup v2 counters. GPU information depends on the first Linux graphics card exposing its model or busy percentage. Missing counters, unrestricted limits and denied readings show as **Unavailable**.
