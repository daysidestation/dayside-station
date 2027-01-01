import { useParams } from 'react-router-dom';
import { GatheringHost } from '../../../../__capabilities/gathering/browser/public.mjs';
import useDocumentTitle from '../../hooks/useDocumentTitle.js';
import { useSignedInPerson } from '../../lib/signedInPerson.js';
import { AppChrome, AppThemeProvider } from '../../lib/ui/index.js';
import { gatheringActivities } from '../gatheringActivities.js';

// Chess draws its words and buttons for a light page, so this page is always light.
const PACK = Object.freeze({
  name: 'gathering',
  character: 'A bright table with people around it. Green marks the one thing to press.',
  defaultColorScheme: 'light',
  // Sheets open in this page's own colours.
  localPortals: true,
  primaryColor: 'green',
  fontFamily: "'Roboto Condensed', sans-serif",
  light: Object.freeze({
    accent: '#1d5c4a',
    colors: Object.freeze({ background: '#f4f6f3', surface: '#ffffff', border: '#b9c6bf', textHigh: '#17312a', textMid: '#3f574f' }),
  }),
});

/** `/gathering/<id>`: one gathering, for a person on a screen of their own. Nobody has to sign in. */
export default function GatheringPage() {
  useDocumentTitle('Together');
  const { id } = useParams();
  const me = useSignedInPerson();
  return (
    <AppThemeProvider pack={PACK} forceColorScheme="light">
      <AppChrome app="Together" width="fluid">
        <GatheringHost key={id} id={id} me={me} activities={gatheringActivities} />
      </AppChrome>
    </AppThemeProvider>
  );
}
