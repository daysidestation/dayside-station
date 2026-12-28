import { forwardRef } from 'react';
import { ChromeTools, FocusModeControl } from './chrome/ChromeTools.jsx';
import { ChromeCommands, ChromeAppSwitcher } from './chrome/ChromeCommands.jsx';
import { ColorSchemeMenu } from './ColorSchemeMenu.jsx';
import { ChromeStatus } from './chrome/ChromeStatus.jsx';
import { ChromeAccount } from './chrome/ChromeAccount.jsx';
import { AppNavigation } from './chrome/AppNavigation.jsx';
import { AppFrame } from './AppFrame.jsx';
export function DaysideWordmark({ app, className = '' }) {
  return (
    <span className={['ds-wordmark', className].filter(Boolean).join(' ')}>
      <img draggable={false} src="/icon.svg" alt="" width="27" height="27" />Dayside <strong>{app}</strong>
    </span>
  );
}

// Playback owns its controls and their lifetime. Keep the existing landmark
// and forward its ref so a wrapping bar can still report its measured height.
export const PlaybackHeader = forwardRef(function PlaybackHeader(
  { app, as: Landmark = 'header', className = '', children, ...props }, ref
) {
  return <Landmark {...props} ref={ref} className={`ds-playback-header ${className}`.trim()}>
    <DaysideWordmark app={app} />
    {children}
  </Landmark>;
});

export function AppChrome({
  commands, tools, focusMode, app, width = 'standard', tabs = [], navigation = tabs.length ? 'tabs' : 'none',
  mobileNavigation = 'bottom', brand, title, activeTab, onTabChange, account, appearance = false, headerActions, status, notices, footer, mainRef, sidebarRef, sidebarActive = false, children }) {
  const actions = Array.isArray(headerActions) ? headerActions : (headerActions ? [headerActions] : []);
  const { notifications, ...viewTools } = tools ?? {};
  const focused = focusMode?.active;
  const actionCount = actions.length + Number(!!account) + Number(!!appearance) + Number(!!notifications);
  if (actionCount > 3) {
    throw new Error('AppChrome allows at most 3 header actions — quiet chrome is the contract');
  }
  const logo = app ? <DaysideWordmark app={app} /> : brand;
  const wordmark = commands && logo ? <ChromeAppSwitcher app={app} commands={commands}>{logo}</ChromeAppSwitcher> : logo;
  return (
    <AppFrame
      hideNavigation={focused}
      layout={app ? { width, navigation, mobileNavigation } : undefined}
      mainRef={mainRef}
      expandedContext={sidebarActive}
      header={<>
        {(!app || title != null) && wordmark}
        <h1 className="ds-chrome__title">{title ?? (app && wordmark)}</h1>
        {actionCount > 0 && <div className="ds-chrome__actions">
          {actions}
          {notifications}
          {appearance && <ColorSchemeMenu />}
          {account && <ChromeAccount account={account} />}
        </div>}
      </>}
      navigation={(!app || navigation !== 'none') && tabs.length > 0 && <AppNavigation tabs={tabs} activeTab={activeTab} onTabChange={onTabChange} />}
      context={sidebarRef && <div ref={sidebarRef} className="ds-chrome__context" hidden={!sidebarActive} />}
      notices={focusMode ? <><FocusModeControl {...focusMode} />{notices}</> : notices}
      footer={footer}
    >
      <ChromeTools tools={viewTools}>{children}</ChromeTools>
      {commands && <ChromeCommands commands={commands} />}
      {status && <ChromeStatus status={status} />}
    </AppFrame>
  );
}

export default AppChrome;
