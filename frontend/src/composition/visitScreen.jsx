import VisitPlace from '../../../__app_modules/learning/instruct/browser/visit-screen.mjs';
import { stageProviders } from './stageProviders.js';

/** A household screen's end of a visit, with everything the instructor may open on it. */
export default function VisitScreen(props) { return <VisitPlace {...props} activities={stageProviders} />; }
