import FitnessApp, { readFitnessDevice } from '../../../__app_modules/wellness/fitness/browser/kiosk.mjs';
import { VisitDoor } from '../../../__app_modules/learning/instruct/browser/visit-door.mjs';
import { stageProviders } from './stageProviders.js';

// Read before the page rewrites its own address, which drops the name.
const DEVICE = readFitnessDevice() || null;

/** Fitness, on a screen that stays on it: Fitness shows an instructor's call in its own
 * places. The call covers the page only when the caller asks for that, or when Fitness has no room. */
export default function FitnessStation(props) {
  return <VisitDoor activities={stageProviders} deviceId={DEVICE}><FitnessApp {...props} /></VisitDoor>;
}
