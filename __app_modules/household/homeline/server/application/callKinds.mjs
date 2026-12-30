/**
 * What Home Line puts on a screen. A call opens the call app and holds the TV's
 * volume. A screen share is one way: it needs no camera, and its own sound is
 * wanted, so the volume stays where it is: not held, and no default level set.
 */
export const homelineCallKinds = Object.freeze({
  call: { view: deviceId => ({ open: `videocall/${deviceId}` }), holdsVolume: true, keepsVolume: false, camera: true },
  screen: { view: deviceId => ({ display: `app:screen-view/${deviceId}` }), holdsVolume: false, keepsVolume: true, camera: false },
});
