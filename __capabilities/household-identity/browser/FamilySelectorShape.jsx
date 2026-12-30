import { Skeleton } from '../../../frontend/src/lib/ui/Skeleton.jsx';
import './FamilySelector.scss';

/** The wheel's circle and its pointer, before the household is known. */
export function FamilySelectorShape() {
  return (
    <div className="family-selector" aria-hidden="true">
      <div className="family-selector-container">
        <div className="wheel-wrapper">
          <div className="wheel-pointer">▼</div>
          <div className="wheel-rotator"><Skeleton circle style={{ width: '95%', height: '95%', margin: '2.5%' }} /></div>
        </div>
      </div>
    </div>
  );
}
