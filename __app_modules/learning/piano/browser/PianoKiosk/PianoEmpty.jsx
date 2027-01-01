import { SkeletonList } from './Skeleton.jsx';
/** Consistent loading / empty / error message for kiosk lists, with an optional
 *  action button (e.g. "Try again" on a load failure). `title` with a `hint`
 *  under it is the two-line form; `message` is the one-line form. */
export default function PianoEmpty({ loading, title, hint, message, actionLabel, onAction }) {
  return (
    <div className="piano-mode__placeholder">
      {loading ? <SkeletonList /> : <p>{title || message || 'Nothing here yet.'}</p>}
      {!loading && title && hint && <p>{hint}</p>}
      {!loading && actionLabel && onAction && (
        <button type="button" className="piano-empty__action" onClick={onAction}>{actionLabel}</button>
      )}
    </div>
  );
}
