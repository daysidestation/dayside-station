import { IconAlertTriangle, IconCircleCheck, IconInfoCircle } from '@tabler/icons-react';

const ICONS = { info: IconInfoCircle, success: IconCircleCheck, warning: IconAlertTriangle, danger: IconAlertTriangle };

/**
 * A boxed note with an icon, placed beside what it affects. Use it only when the note changes what the
 * person would do, at most once per section. Help for one field belongs in that field's description.
 * @param {{tone?: 'info'|'success'|'warning'|'danger', icon?: React.ElementType, action?: React.ReactNode, children: React.ReactNode}} props
 */
export function Callout({ tone = 'info', icon: Icon = ICONS[tone], action = null, className = '', children, ...rest }) {
  return (
    <div role={tone === 'danger' ? 'alert' : 'note'} {...rest} className={`ds-callout ds-callout--${tone} ${className}`.trim()}>
      <span className="ds-callout__icon"><Icon size={22} aria-hidden="true" /></span>
      <div className="ds-callout__body">{children}</div>
      {action}
    </div>
  );
}

export default Callout;
