import { pageCallKind } from '../../../../../__capabilities/calling/server/public.mjs';

/** How a screen takes a visit: it rings until someone presses Answer, or opens by itself. */
export const VISIT_ANSWERS = Object.freeze(['ask', 'drop-in']);

/**
 * A visit opens its own page on the screen, and the screen gets its content back afterwards. The page rings there with
 * the camera and microphone off, so the camera is not checked before it opens: whoever is there may say no.
 */
export const visitCallKind = Object.freeze({
  view: deviceId => ({ open: `visit/${deviceId}` }), holdsVolume: true, keepsVolume: false, camera: false,
});

/** A visit to a screen whose own page stays open, such as the gym's: the page is told, and shows the visit over itself. */
export const pageVisitKind = deps => pageCallKind({ type: 'visit-call', ...deps });

/** The screens of the house that take a visit, from what each device declares. */
export const visitPlaces = devices => devices.filter(device => VISIT_ANSWERS.includes(device.capabilities?.visits))
  .map(({ id, name, location, capabilities }) => ({ id, name: name || location || id, location: location ?? null,
    answer: capabilities.visits, kind: capabilities.contentControl ? 'screen' : 'page' }));
