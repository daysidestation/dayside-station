// The row of actions for one opened thing (an article, a magazine). Three places and no more: the main action, filled,
// with its other ways under its arrow; at most two plain actions used often; and ⋯ for the rest. Every part is the
// shared Button, so the row looks the same in every app.
import { forwardRef } from 'react';
import { Menu } from '@mantine/core';
import { ActionMenu } from './ActionMenu.jsx';
import { Button } from './Button.jsx';
import { UiIcon } from './UiIcon.jsx';
import './ActionRow.scss';

const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' };

/** Menu entries: `{ label, note, icon, onSelect, href, disabled }`; `note` is a second line in smaller words. One with `href` is a link to a new tab. Empty ones are skipped. */
function entries(items) {
  return items.filter(Boolean).map(({ label, note, icon, onSelect, href, disabled }) => (
    <Menu.Item key={label} disabled={disabled} onClick={onSelect} leftSection={icon ? <UiIcon name={icon} size={16} /> : null}
      {...(href ? { component: 'a', href, ...NEW_TAB } : {})}>
      {label}
      {note && <span className="ds-action-note">{note}</span>}
    </Menu.Item>
  ));
}

/**
 * The main action: one filled button that does what it says. `others` are the other ways to do the same thing, under an
 * arrow joined to it, named by `othersLabel`. With `href` the button is a link to a new tab. `roomFor`: other words the
 * label may change to while the page is open; the button is wide enough for them from the start.
 */
export const MainAction = forwardRef(function MainAction({ label, icon, href, onClick, others = [], othersLabel, roomFor = null, ...rest }, ref) {
  const sign = icon && <UiIcon name={icon} size={18} />;
  const face = (
    <span className="ds-main-action__faces">
      <span className="ds-main-action__face">{sign}<span className="ds-main-action__label">{label}</span></span>
      {roomFor && <span className="ds-main-action__face ds-main-action__room" aria-hidden="true">{sign}<span>{roomFor}</span></span>}
    </span>
  );
  const ways = others.filter(Boolean);
  return (
    <div className="ds-main-action" data-split={ways.length > 0 || undefined}>
      {href
        ? <a {...rest} ref={ref} href={href} {...NEW_TAB} onClick={onClick} className="ds-touch ds-touch--primary" data-density="compact">{face}</a>
        : <Button {...rest} ref={ref} density="compact" wrapLabel={false} onClick={onClick}>{face}</Button>}
      {ways.length > 0 && (
        <ActionMenu position="bottom-end" trigger={
          <Button density="compact" wrapLabel={false} className="ds-main-action__others" aria-label={othersLabel}><UiIcon name="chevronDown" size={18} /></Button>
        }>
          {entries(ways)}
        </ActionMenu>
      )}
    </div>
  );
});

/** `main` is a `MainAction`; the children are the plain actions beside it; `more` are the entries of its ⋯ menu. */
export function ActionRow({ main = null, more = [], children, className = '', ...rest }) {
  const rare = more.filter(Boolean);
  return (
    <div {...rest} className={`ds-action-row ${className}`.trim()}>
      {main}
      {children}
      {rare.length > 0 && (
        <ActionMenu position="bottom-end" trigger={
          <Button variant="plain" density="compact" tone="muted" wrapLabel={false} aria-label="More"><UiIcon name="more" size={20} /></Button>
        }>
          {entries(rare)}
        </ActionMenu>
      )}
    </div>
  );
}

export default ActionRow;
