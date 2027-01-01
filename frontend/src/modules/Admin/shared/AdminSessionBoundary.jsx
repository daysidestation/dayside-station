import React from 'react';
import AuthGate from '../../Auth/AuthGate.jsx';
import { useAdminTokenKey } from './useAdminSessionKey.js';

/** Remount Admin UI whenever its authenticated session changes. */
export default function AdminSessionBoundary({ children }) {
  const sessionKey = useAdminTokenKey();
  return (
    <React.Fragment key={sessionKey}>
      <AuthGate app="admin">{children}</AuthGate>
    </React.Fragment>
  );
}
