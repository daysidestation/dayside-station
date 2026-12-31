import CallShell from '../../../__capabilities/calling/browser/shell.mjs';
import { stageProviders } from './stageProviders.js';

/** A call that has a household screen to itself, with everything the caller may open on it. */
export default function CallScreen(props) { return <CallShell {...props} providers={stageProviders} />; }
