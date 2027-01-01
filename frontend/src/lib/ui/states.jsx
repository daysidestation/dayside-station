//
// The Loading / Error / Empty triad — the only way DS apps render async
// states. ErrorState REQUIRES a retry action: a dead-end error screen is a
// spec violation (anti-slop Tier 2), so its absence throws loudly.
import { Button } from './Button.jsx';
import { DataSlot } from './DataSlot.jsx';
import './ds.scss';

/** Shared root/typography for async states, including domain unavailable/partial notices. */
export function StateMessage({ state = 'empty', title, titleAs: Title = 'p', detail, icon, children, className = '', ...props }) {
  return <div {...props} className={`ds-state ds-state--${state} ${className}`.trim()}>
    {icon}
    {title != null && <Title className="ds-state__title">{title}</Title>}
    {detail != null && <p className="ds-state__detail">{detail}</p>}
    {children}
  </div>;
}

// A loading-only region. Keep DataSlot mounted across outcomes whenever possible.
export function LoadingState({
  componentId, regionId, placeholder, label = 'content', rows, text, children, className = '', ...props
}) {
  const Shape = placeholder ?? (children == null ? undefined : () => <div aria-hidden="true">{children}</div>);
  return (
    <DataSlot {...props} name={label} outcome="loading" count={rows}
      componentId={componentId} regionId={regionId} placeholder={Shape}
      className={`ds-state--loading ${className}`.trim()} aria-label={`Loading ${label}`}
      header={text != null && <p className="ds-state__detail">{text}</p>} />
  );
}

/** What a person can do about a failed read; the technical message stays under Details. */
function plainReason(error) {
  if (error?.status === 401 || error?.status === 403) return 'You are not signed in to an account that can see this.';
  if (error?.status === 404) return 'It is not set up yet, or it no longer exists.';
  return 'Check the connection, then try again.';
}

/** `detail` replaces the reason derived from the error, for a failure that is not a connection problem. */
export function ErrorState({ error, onRetry, label = 'This section', title = `${label} failed to load`, detail, retryLabel = 'Retry', className, titleAs }) {
  if (typeof onRetry !== 'function') {
    throw new Error('ErrorState requires onRetry — errors must offer a next step');
  }
  return (
    <StateMessage state="error" role="alert" title={title} titleAs={titleAs} detail={detail ?? plainReason(error)} className={className}>
      {error?.message && (
        <details className="ds-state__technical">
          <summary>Details</summary>
          <p className="ds-state__detail">{error.message}</p>
        </details>
      )}
      <Button density="compact" variant="secondary" onClick={onRetry}>{retryLabel}</Button>
    </StateMessage>
  );
}

export function EmptyState({ title, hint, action, className, titleAs }) {
  return (
    <StateMessage state="empty" title={title} titleAs={titleAs} detail={hint || undefined} className={className}>
      {action ? (
        <Button density="compact" variant="secondary" onClick={action.onClick}>{action.label}</Button>
      ) : null}
    </StateMessage>
  );
}
