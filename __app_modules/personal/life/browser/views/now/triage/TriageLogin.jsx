import { useContext } from 'react';
import { inPhoneApp } from '@/lib/daysideKiosk.js';
import LoginScreen from '@/modules/Auth/LoginScreen.jsx';
import { LifeUserContext } from '../../../hooks/useLifeUser.js';

export function TriageLogin({ signInReason, onLogin }) {
  const member = useContext(LifeUserContext);
  const owner = member?.displayName || member?.username;
  if (inPhoneApp()) {
    return <p role="status" className="life-muted">Only the person these triage cards belong to can answer them.</p>;
  }
  return <div className="life-triage__login">
    <p role="status" className="life-muted">
      {signInReason === 'session_user_mismatch' && owner
        ? `Sign in as ${owner} to answer their triage cards.`
        : 'Sign in to answer triage cards.'}
    </p>
    <LoginScreen onLogin={onLogin} />
  </div>;
}
