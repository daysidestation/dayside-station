import { createContext, forwardRef, useContext } from 'react';
import { Title, useComputedColorScheme } from '@mantine/core';
import lockupOnDark from '../../assets/brand/lockup-on-dark.svg';
import lockupOnLight from '../../assets/brand/lockup-on-light.svg';
import { AppThemeProvider } from '../../lib/ui/AppThemeProvider.jsx';
import { PublicAuthContext } from './PublicAuthContext.jsx';
import './Auth.scss';

const PRODUCT = 'Dayside Station';
const PageContext = createContext(false);

/**
 * The branded frame around every sign-in and setup state.
 *
 * `page`: this is the whole window. It follows the person's dark or light choice
 * and carries the horizon. Without it the frame is a panel inside an app's own
 * page, and takes that page's scheme.
 * `wide` is for the longer setup forms. Other props go to the content region.
 */
const AuthFrame = forwardRef(function AuthFrame({ page = false, wide = false, children, ...region }, ref) {
  const around = useComputedColorScheme('dark');
  return <PageContext.Provider value={page}>
    <AppThemeProvider pack="front" scopeId="auth-theme" forceColorScheme={page ? undefined : around}>
      <div className={`auth-container${page ? ' auth-container--page' : ''}`}>
        <div className={`auth-card${wide ? ' auth-card--wide' : ''}`}>
          <Brand />
          <section {...region} ref={ref}>{children}</section>
        </div>
        {page && <div className="auth-horizon" aria-hidden="true">
          <div className="auth-horizon__sun" /><div className="auth-horizon__earth" />
        </div>}
      </div>
    </AppThemeProvider>
  </PageContext.Provider>;
});
export default AuthFrame;

/** The lockup leads. The household's own name, when it has one, is a quiet second line. */
function Brand() {
  const scheme = useComputedColorScheme('dark');
  const name = useContext(PublicAuthContext)?.data?.householdName?.trim();
  return <header className="auth-brand">
    <img className="auth-brand__lockup" src={scheme === 'light' ? lockupOnLight : lockupOnDark} alt={PRODUCT} />
    {name && name !== PRODUCT && <p className="auth-brand__household">{name}</p>}
  </header>;
}

/** The heading of one state. It is the page's main heading only when the frame is the page. */
export function AuthTitle({ children }) {
  return <Title order={useContext(PageContext) ? 1 : 3} className="auth-title">{children}</Title>;
}

/** One sentence under the heading. */
export const AuthLead = ({ children, ...props }) => <p {...props} className="auth-lead">{children}</p>;
