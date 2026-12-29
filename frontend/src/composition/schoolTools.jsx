import { lazy, Suspense } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { AppChrome, AppThemeProvider, LoadingState } from '@/lib/ui';
import useDocumentTitle from '@/hooks/useDocumentTitle.js';
import { RouteActivity } from '../../../__capabilities/screen-host/browser/publishers.mjs';

const SchoolWorkspace = lazy(() => import('./school/teacher.jsx'));

/**
 * School's instructor tools on a station without scoped sign-in, where Instruct cannot open.
 * School serves these reads and writes by its own teacher rules, with or without Instruct.
 * Courses, Live and every /instruct API stay closed.
 */
export default function SchoolTools() {
  const { pathname, search, hash } = useLocation();
  useDocumentTitle('School tools');
  if (!/^\/school\/teacher(?:-next)?(?:\/|$)/.test(pathname)) {
    return <Navigate replace to={{ pathname: '/school/teacher', search, hash }} />;
  }
  return <RouteActivity appId="instruct">
    <AppThemeProvider pack="health">
      <AppChrome app="School" width="standard" appearance>
        <Suspense fallback={<LoadingState label="School tools" />}><SchoolWorkspace withoutSignIn /></Suspense>
      </AppChrome>
    </AppThemeProvider>
  </RouteActivity>;
}
