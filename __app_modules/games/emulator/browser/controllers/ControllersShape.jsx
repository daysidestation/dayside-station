import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import './ControllerManager.scss';

/** Paired controllers before the Bluetooth status is read: a name, a state and the row's buttons. */
export function ControllerRowsShape() {
  return <ul className="ctl-manager__list" aria-hidden="true">{[1, 2].map(n => (
    <li key={n} className="ctl-manager__row" aria-hidden="true">
      <span />
      <div className="ctl-manager__name"><strong><SkeletonText width="12ch" /></strong><small><SkeletonText width="5ch" /></small></div>
      <span className="ctl-manager__status"><SkeletonText width="6ch" /></span>
      <div className="ctl-manager__actions"><button type="button" disabled tabIndex={-1}>{'\u00a0'.repeat(12)}</button></div>
    </li>
  ))}</ul>;
}

/** The controller screen while its code arrives. */
export function ControllersShape() {
  return (
    <div className="ctl-manager" aria-hidden="true">
      <header className="ctl-manager__header"><h1>Controllers</h1></header>
      <div className="ctl-manager__body">
        <ControllerRowsShape />
        <aside className="ctl-manager__live"><h2>Live input</h2></aside>
      </div>
    </div>
  );
}
