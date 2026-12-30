import VisitPlace from '../../../__app_modules/learning/instruct/browser/visit-screen.mjs';
import { visitActivities } from './visitActivities.js';

/** A household screen's end of a visit, with everything the instructor may open on it. */
export default function VisitScreen(props) { return <VisitPlace {...props} activities={visitActivities} />; }
