# Computer activity

A record of where time goes on a computer, for the person who owns it. `__capabilities/computer-activity/` owns it. Only the browser extension's frame exists; **no source collects anything yet**.

## Browser extension

The activity log is one feature of the [Dayside Dispatch extension](../../../__platforms/chromium/shell/README.md). Add `computer-activity/browser` to the device record's `profiles`. A build without it cannot ask for browsing history.

Its settings section lists each source in `chromium/browser/activity-sources.js` with what it would record. A source has two separate conditions, and runs only when both hold: the person turned it on, and the browser allows it. At install none of this access is held. Turning a source on asks for that source's access; turning it off gives back whatever no other running source needs. Private windows are excluded.

To build a source, implement its collection and set `available: true`. Keep `optional_permissions` in `index.json` equal to the permissions the sources name. A test checks this.
