import { pageCallKind } from '../../../../../__capabilities/calling/server/public.mjs';

/** How a screen takes a visit: it rings until someone presses Answer, or opens by itself. */
export const VISIT_ANSWERS = Object.freeze(['ask', 'drop-in']);

/**
 * A page that is open on the screen and takes calls itself, such as a child's page with a game on it, is asked first and
 * stays. Otherwise a visit opens its own page on the screen, and the screen gets its content back afterwards. That page
 * rings with the camera and microphone off, so the camera is not checked before it opens: whoever is there may say no.
 * The screen opens at its everyday volume and is not held at the 5 of a Home Line call: the instructor has no control
 * for it, and 5 is no sound at all on a tablet with few steps, neither for the ring nor for the voice.
 */
export const visitCallKind = Object.freeze({
  view: deviceId => ({ open: `visit/${deviceId}` }), openPage: 'page-visit', holdsVolume: false, keepsVolume: false, camera: false,
});

/** A visit to a screen whose own page stays open, such as the gym's: the page is told, and shows the visit over itself. */
export const pageVisitKind = deps => pageCallKind({ type: 'visit-call', ...deps });

/** The screens of the house that take a visit, from what each device declares. */
export const visitPlaces = devices => devices.filter(device => VISIT_ANSWERS.includes(device.capabilities?.visits))
  .map(({ id, name, location, capabilities }) => ({ id, name: name || location || id, location: location ?? null,
    answer: capabilities.visits, kind: capabilities.contentControl ? 'screen' : 'page' }));
