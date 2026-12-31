import FitnessApp, { readFitnessDevice } from '../../../__app_modules/wellness/fitness/browser/kiosk.mjs';
import { VisitDoor } from '../../../__app_modules/learning/instruct/browser/visit-door.mjs';
import { stageProviders } from './stageProviders.js';

// Read before the page rewrites its own address, which drops the name.
const DEVICE = readFitnessDevice() || null;

/** Fitness, on a screen that stays on it: an instructor's visit shows over the page. */
export default function FitnessStation(props) {
  return <VisitDoor activities={stageProviders} deviceId={DEVICE}><FitnessApp {...props} /></VisitDoor>;
}
