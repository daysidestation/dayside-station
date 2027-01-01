import { SubmitButton } from '#frontend/lib/ui/SubmitButton.jsx';
import { StateMessage } from '#frontend/lib/ui/states.jsx';
import { SchoolRosterLoading } from './SchoolRosterLoading.jsx';
import { SchoolActivityFrame } from './portal/SchoolActivityFrame.jsx';
import { SchoolButton } from './portal/SchoolButton.jsx';

export function SchoolStartup({ status, retryRoster, timing }) {
  const retryingRoster = status === 'retrying';
  const showRecovery = status === 'error' || retryingRoster;
  return <div className="school-app">
    <SchoolActivityFrame layout="focus" className="school-startup" title="School">
      <StateMessage state={showRecovery && !retryingRoster ? 'error' : 'loading'}>
        {showRecovery ? (
          <>
            {retryingRoster
              ? <p role="status">Loading the learner list…</p>
              : <p role="alert">Could not load the learner list.</p>}
            <SubmitButton as={SchoolButton} type="button" pending={retryingRoster} onClick={retryRoster}>
              {retryingRoster ? 'Connecting…' : 'Try again'}
            </SubmitButton>
          </>
        ) : <p role="status">Opening School…</p>}
        {status !== 'error' && <SchoolRosterLoading timing={timing} />}
      </StateMessage>
    </SchoolActivityFrame>
  </div>;
}
