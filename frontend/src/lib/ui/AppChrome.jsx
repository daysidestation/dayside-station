import { ColorSchemeMenu } from './ColorSchemeMenu.jsx';
import { ChromeStatus } from './chrome/ChromeStatus.jsx';
import { ChromeAccount } from './chrome/ChromeAccount.jsx';
import { AppNavigation } from './chrome/AppNavigation.jsx';
import { AppFrame } from './AppFrame.jsx';
export function DaysideWordmark({ app, className = '' }) {
  return (
    <span className={['ds-wordmark', className].filter(Boolean).join(' ')}>
      <img src="/icon.svg" alt="" width="27" height="27" />Dayside <strong>{app}</strong>
    </span>
  );
}

export function AppChrome({
  app, width = 'standard', tabs = [], navigation = tabs.length ? 'tabs' : 'none',
  mobileNavigation = 'bottom', brand, title, activeTab, onTabChange, account, appearance = false, headerActions, status, notices, footer, mainRef, sidebarRef, sidebarActive = false, children }) {
  const actions = Array.isArray(headerActions) ? headerActions : (headerActions ? [headerActions] : []);
  const actionCount = actions.length + Number(!!account) + Number(!!appearance);
  if (actionCount > 3) {
    throw new Error('AppChrome allows at most 3 header actions — quiet chrome is the contract');
  }
  return (
    <AppFrame
      layout={app ? { width, navigation, mobileNavigation } : undefined}
      mainRef={mainRef}
      expandedContext={sidebarActive}
      header={<>
        {app ? title != null && <DaysideWordmark app={app} /> : brand}
        <h1 className="ds-chrome__title">{title ?? (app && <DaysideWordmark app={app} />)}</h1>
        {actionCount > 0 && <div className="ds-chrome__actions">
          {actions}
          {appearance && <ColorSchemeMenu />}
          {account && <ChromeAccount account={account} />}
        </div>}
      </>}
      navigation={(!app || navigation !== 'none') && tabs.length > 0 && <AppNavigation tabs={tabs} activeTab={activeTab} onTabChange={onTabChange} />}
      context={sidebarRef && <div ref={sidebarRef} className="ds-chrome__context" hidden={!sidebarActive} />}
      notices={notices}
      footer={footer}
    >
      {children}
      {status && <ChromeStatus status={status} />}
    </AppFrame>
  );
}

export default AppChrome;
