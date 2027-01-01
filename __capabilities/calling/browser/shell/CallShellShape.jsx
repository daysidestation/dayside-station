import { Skeleton } from '#frontend/lib/ui/Skeleton.jsx';
import './callShell.scss';

/** The screen while a call is opening. */
export default function CallShellShape() {
  return <div className="call-shell" aria-hidden="true">
    <Skeleton height="100%" radius="0" />
    <div className="call-shell__bar">
      <Skeleton width="8em" height="2.8em" radius="2em" />
      <Skeleton width="6em" height="2.8em" radius="2em" />
    </div>
  </div>;
}
