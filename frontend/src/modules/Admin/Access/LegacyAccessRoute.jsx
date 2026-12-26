import { useContext } from 'react';
import { Navigate } from 'react-router-dom';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import { ACCESS_HOME } from './accessLinks.js';

/**
 * The role editors and the API Explorer work only with scoped sign-in. On a
 * station without it their old addresses lead into the Access view, which
 * answers in every mode; with it they open where they always have.
 */
export default function LegacyAccessRoute({ children }) {
  const auth = useContext(PublicAuthContext)?.data;
  if (auth && auth.sessionMode !== 'scoped') return <Navigate to={ACCESS_HOME} replace />;
  return children;
}
