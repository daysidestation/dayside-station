import { useContext } from 'react';
import { AssignmentContext } from '@/lib/identity/AssignmentLauncher.jsx';
import { WithoutScopedSignIn } from '@/modules/Auth/AuthGate.jsx';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import SchoolTools from './schoolTools.jsx';

const substitutes = { instruct: SchoolTools };

/**
 * What Instruct adds to other apps. Guidance needs scoped sign-in, so a station
 * without it shows no assignment button and keeps School's tools at the Teacher address.
 */
export function InstructAccess({ assignments, children }) {
  const scoped = useContext(PublicAuthContext)?.data?.sessionMode === 'scoped';
  return <WithoutScopedSignIn.Provider value={substitutes}>
    <AssignmentContext.Provider value={scoped ? assignments : null}>{children}</AssignmentContext.Provider>
  </WithoutScopedSignIn.Provider>;
}
