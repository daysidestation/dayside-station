import { chessTogether } from '../../../__app_modules/games/chess/browser/gathering.mjs';

/**
 * What a gathering's page can show and start, by the kind the station knows it as, in the order it is offered. To add
 * one, write its view in the app that owns it (the shape is in Gathering's `browser/GatheringHost.jsx`) and add a line.
 * What a plain call can open is a list of its own, `stageProviders.js`.
 */
export const gatheringActivities = new Map([
  ['chess', chessTogether],
]);
