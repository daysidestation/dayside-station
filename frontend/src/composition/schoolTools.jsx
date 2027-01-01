import { lazy, Suspense, useContext } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { AppChrome, AppThemeProvider, DataSlot } from '@/lib/ui';
import WorkspaceShape from '../../../__app_modules/learning/school/browser/teacher-shape.mjs';
import LoginScreen from '@/modules/Auth/LoginScreen.jsx';
import { HeldPage } from '@/modules/Auth/heldRoute.jsx';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import useDocumentTitle from '@/hooks/useDocumentTitle.js';
import { RouteActivity } from '../../../__capabilities/screen-host/browser/publishers.mjs';

const SchoolWorkspace = lazy(() => import('./school/teacher.jsx'));

/**
 * School's instructor tools for someone Instruct does not admit, on a station without scoped sign-in.
 * School serves these reads and writes by its own teacher rules, with or without Instruct.
 * Every /instruct API stays closed. /instruct itself first offers the administrator sign-in.
 */
export default function SchoolTools() {
  return <HeldPage><Tools /></HeldPage>;
}

function Tools() {
  const { pathname, search, hash } = useLocation();
  const { data, reload } = useContext(PublicAuthContext);
  useDocumentTitle('School tools');
  if (!/^\/school\/teacher(?:-next)?(?:\/|$)/.test(pathname)) {
    if (data?.browserAccess?.signedIn === false) return <LoginScreen page onLogin={reload} />;
    return <Navigate replace to={{ pathname: '/school/teacher', search, hash }} />;
  }
  return <RouteActivity appId="instruct">
    <AppThemeProvider pack="health">
      <AppChrome app="School" width="standard" appearance>
        <Suspense fallback={<DataSlot componentId="schoolTools.Tools" regionId="Workspace" name="School tools" outcome="loading" placeholder={WorkspaceShape} />}><SchoolWorkspace withoutSignIn /></Suspense>
      </AppChrome>
    </AppThemeProvider>
  </RouteActivity>;
}
