import { Skeleton, SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { ConsoleTabs } from './ConsoleTabs.jsx';
import './ArcadeShell.scss';

// Unknown consoles: the tab strip draws blank tabs for them.
const TABS = Array.from({ length: 4 }, () => ({ placeholder: true, label: '\u00a0' }));

/** The arcade before its library: a shelf of covers over the console tabs. */
export function ArcadeShape() {
  return (
    <div className="emu-arcade-shell" aria-hidden="true">
      <div className="emu-controller-indicator"><button type="button" disabled tabIndex={-1} className="emu-controller-chip"><SkeletonText width="8ch" /></button></div>
      <div className="emu-arcade-shell__body">
        <div className="emu-grid-wrap">
          <div className="emu-grid" style={{ '--emu-cover-h': '26vh' }}>
            {[1, 2, 3, 4, 5, 6].map(n => <div key={n} className="emu-grid__cell"><div className="emu-cover"><Skeleton height="100%" radius={0} /></div></div>)}
          </div>
        </div>
      </div>
      <ConsoleTabs consoles={TABS} />
    </div>
  );
}
